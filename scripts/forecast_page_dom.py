"""Small declarative selector subset shared by inert HTML and Chromium capture."""
import re

FILTER = re.compile(r'''(?:([.#])([a-zA-Z0-9_-]+)|\[([a-zA-Z][a-zA-Z0-9_-]*)(?:([*]?=)["']([a-zA-Z0-9_./:-]+)["'])?\])''')
SIMPLE = re.compile(r"(?:[a-zA-Z][a-zA-Z0-9_-]*|\*)")


def xpath_for(query):
    """Tag, #id, .class, attribute, attribute=value, and descendant selectors only."""
    if not isinstance(query, str) or not query.strip() or len(query) > 180:
        raise ValueError("Invalid selector in recipe.")
    result = "."
    for part in query.split():
        tag = SIMPLE.match(part)
        index = tag.end() if tag else 0
        test = []
        while index < len(part):
            match = FILTER.match(part, index)
            if not match:
                raise ValueError("Use simple CSS selectors: tag, #id, .class, [attr], or descendants.")
            prefix, value, attribute, operation, operand = match.groups()
            if prefix == ".":
                test.append(f"contains(concat(' ', normalize-space(@class), ' '), ' {value} ')")
            elif prefix == "#":
                test.append(f"@id = '{value}'")
            elif operation == "*=":
                test.append(f"contains(@{attribute}, '{operand}')")
            elif operation == "=":
                test.append(f"@{attribute} = '{operand}'")
            else:
                test.append(f"@{attribute}")
            index = match.end()
        result += "/descendant-or-self::" + (tag[0] if tag else "*") + "".join(f"[{value}]" for value in test)
    return result


def hidden(node):
    return (
        node.tag in {"script", "template", "noscript", "style", "iframe"}
        or node.get("hidden") is not None
        or node.get("aria-hidden") == "true"
        or bool(re.search(r"(?:display\s*:\s*none|visibility\s*:\s*hidden)", node.get("style", ""), re.I))
    )


class Html:
    """Parse an untrusted page without scripts, external resources or XML entities."""
    def __init__(self, body, charset=None):
        from lxml import html
        import codecs

        try:
            encoding = codecs.lookup(charset).name if charset else None
        except LookupError as error:
            raise ValueError("Publisher declared an unsupported charset.") from error
        self.root = html.document_fromstring(body, parser=html.HTMLParser(encoding=encoding, no_network=True))

    def matches(self, scope, query, limit):
        root = self.root if scope is None else scope
        tags = root.xpath(xpath_for(query))[:limit + 1]
        return [tag for tag in tags if (scope is None or tag is not scope) and
                not any(hidden(node) for node in (tag, *tag.iterancestors()))]

    @staticmethod
    def children(node):
        return [child for child in node if isinstance(child.tag, str)]

    @staticmethod
    def value(node, attr):
        if attr:
            return node.get(attr, "")
        def visible_text(element):
            if element.text:
                yield element.text
            for child in element:
                if isinstance(child.tag, str) and not hidden(child):
                    yield from visible_text(child)
                if child.tail:
                    yield child.tail
        return " ".join(visible_text(node))
