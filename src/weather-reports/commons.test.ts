import { expect, test } from "vitest";
import { commonsReports } from "./commons.js";

const image = (id: number, license: string, thumb: string, mime = "image/jpeg") => ({
  title: "File:Ice storm.jpg",
  pageid: id,
  imageinfo: [{ mime, thumburl: thumb, extmetadata: { Artist: { value: "<b>Photo Author</b>" }, LicenseShortName: { value: license } } }],
});
test("lists licensed raster photo references, accepts only Wikimedia thumbnails with credit", () => {
  const thumb = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/aa/Shore.jpg/420px-Shore.jpg";
  const rows = commonsReports(
    {
      query: {
        pages: [
          image(7, "CC BY-SA 4.0", thumb),
          image(8, "CC BY 4.0", "https://example.invalid/a.jpg"),
          image(9, "All rights reserved", thumb),
          image(10, "Public domain", thumb, "image/svg+xml"),
        ],
      },
    },
    10,
  );
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({
    url: "https://commons.wikimedia.org/?curid=7",
    photo: { thumbnail: thumb, credit: "Photo Author", license: "CC BY-SA 4.0" },
  });
  expect(rows[1]?.photo).toBeUndefined();
  expect(rows[0]?.publishedAt).toBeNull();
});
