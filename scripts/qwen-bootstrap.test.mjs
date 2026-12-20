import assert from "node:assert/strict";
import { test } from "vitest";
import { chooseOllamaPort, managedPort, ownerPort, prepareQwen, usesLocalDocker, withQwenLock } from "./qwen-bootstrap.mjs";

const small = "qwen2.5:1.5b";
const large = "qwen3:4b";
const qwen = { model_info: { "general.architecture": "qwen3" }, capabilities: ["completion"] };
const mock = (rows, models, { policy = true, pulls = true } = {}) => {
  const calls = [];
  const read = async (port, path, body) => {
    calls.push([port, path, body]);
    if (path === "/api/v1/cloud") return { disabled: policy };
    if (path === "/api/tags") return { models: rows };
    if (path === "/api/show") return models.get(body.model) ?? null;
    if (path === "/api/pull" && pulls) {
      assert.deepEqual(body, { model: small, stream: false });
      models.set(small, qwen);
      return { status: "success" };
    }
    throw new Error("Unavailable");
  };
  return { calls, read };
};

test("chooses the owner's verified local daemon; anything unverified uses the isolated managed port", async () => {
  assert.equal(await chooseOllamaPort({}, mock([], new Map()).read), ownerPort);
  assert.equal(await chooseOllamaPort({}, mock([], new Map(), { policy: false }).read), managedPort);
  assert.equal(await chooseOllamaPort({}, () => Promise.reject(Error("owner unavailable"))), managedPort);
});

test("normal launch reuses installed Qwen, including a local alias, without pulling or starting a sidecar", async () => {
  for (const name of [large, "my-local-meteorologist:latest"]) {
    const { calls, read } = mock([{ model: name, details: { family: "qwen3" } }], new Map([[name, qwen]]));
    assert.equal(await prepareQwen({ port: ownerPort, startManaged: () => assert.fail("didn't need Docker") }, read), "reused");
    assert.equal(calls.filter(([, path]) => path === "/api/pull").length, 0);
  }
});

test("missing model is pulled once by the managed sidecar, then reused by a later start", async () => {
  let serviceStarts = 0;
  const models = new Map();
  const { calls, read } = mock([], models);
  const options = {
    port: managedPort,
    startManaged: () => {
      serviceStarts++;
    },
  };
  assert.equal(await prepareQwen(options, read), "installed");
  assert.equal(await prepareQwen(options, read), "reused");
  assert.equal(serviceStarts, 2); // Compose up -d on the same project/service is idempotent.
  assert.equal(calls.filter(([, path]) => path === "/api/pull").length, 1);
  assert(calls.every(([port]) => port === managedPort));
});

test("does not modify cloud-enabled or suspicious existing model stores", async () => {
  const owner = mock([], new Map(), { policy: false });
  await assert.rejects(prepareQwen({ port: ownerPort }, owner.read), /cloud features/);
  assert.deepEqual(
    owner.calls.map(([, path]) => path),
    ["/api/v1/cloud"],
  );
  const suspicious = mock([], new Map([[small, { ...qwen, remote_host: "somewhere" }]]));
  await assert.rejects(prepareQwen({ port: ownerPort }, suspicious.read), /other than a local chat model/);
  assert(suspicious.calls.every(([, path]) => path !== "/api/pull"));
  await assert.rejects(prepareQwen({ port: ownerPort }, mock([], new Map(), { pulls: false }).read), /Unavailable/);
});

test("concurrent launches share a lock and an aborted pull does not leave a persistent lock", async () => {
  let entered;
  const ready = new Promise((resolve) => {
    entered = resolve;
  });
  let release;
  const blocker = new Promise((resolve) => {
    release = resolve;
  });
  const first = withQwenLock(async () => {
    entered();
    await blocker;
    throw new Error("interrupted");
  });
  await ready;
  assert.equal(await withQwenLock(() => assert.fail("duplicate provisioning")), undefined);
  release();
  await assert.rejects(first, /interrupted/);
  assert.equal(await withQwenLock(() => "retry"), "retry");
});

test("remote and unverified explicit Docker contexts cannot operate on this machine's Ollama or mount its inventory", () => {
  assert.equal(usesLocalDocker({}), true);
  assert.equal(usesLocalDocker({ DOCKER_HOST: "unix:///var/run/docker.sock" }), true);
  assert.equal(usesLocalDocker({ DOCKER_HOST: "ssh://remote" }), false);
  assert.equal(usesLocalDocker({ DOCKER_HOST: "tcp://docker.example:2376" }), false);
  assert.equal(
    usesLocalDocker({ DOCKER_CONTEXT: "release" }, () => ({ status: 0, stdout: "ssh://remote" })),
    false,
  );
  assert.equal(
    usesLocalDocker({ DOCKER_CONTEXT: "unknown" }, () => ({ status: 1, stdout: "" })),
    false,
  );
  assert.equal(
    usesLocalDocker({ DOCKER_CONTEXT: "desktop-linux" }, () => ({ status: 0, stdout: "unix:///path/to/docker.sock" })),
    true,
  );
});

test("current managed Ollama reports local-only policy at /api/status", async () => {
  let installed = false;
  const calls = [];
  const read = async (port, route) => {
    calls.push([port, route]);
    if (route === "/api/v1/cloud") throw Object.assign(new Error("Not found"), { status: 404 });
    if (route === "/api/status") return { cloud: { disabled: true, source: "env" } };
    if (route === "/api/tags") return { models: [] };
    if (route === "/api/show") return installed ? { model_info: { "general.architecture": "qwen2" }, capabilities: ["completion"] } : null;
    if (route === "/api/pull") { installed = true; return { status: "success" }; }
    throw new Error("Unexpected route");
  };
  const result = await prepareQwen({ port: managedPort, startManaged: async () => {} }, read);
  assert.equal(result, "installed");
  assert(calls.some(([, route]) => route === "/api/status"));
  assert(calls.some(([, route]) => route === "/api/pull"));
  assert.equal(await chooseOllamaPort({}, read), ownerPort);
});

test("a current Ollama with cloud features enabled is not pulled from or used", async () => {
  const routes = [];
  const read = async (_port, route) => {
    routes.push(route);
    if (route === "/api/v1/cloud") throw Object.assign(new Error("Not found"), { status: 404 });
    if (route === "/api/status") return { cloud: { disabled: false } };
    throw new Error("unexpected route");
  };
  await assert.rejects(prepareQwen({ port: ownerPort }, read), /cloud features disabled/);
  assert.deepEqual(routes, ["/api/v1/cloud", "/api/status"]);
});
