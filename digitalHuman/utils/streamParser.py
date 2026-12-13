# -*- coding: utf-8 -*-
'''
@File    :   parse.py
@Author  :   一力辉
'''

from typing import AsyncIterable, AsyncIterator, Tuple

from digitalHuman.protocol import EVENT_TYPE, eventStreamResponse

__all__ = ['resonableStreamingParser']


async def resonableStreamingParser(
    generator: AsyncIterable[Tuple[EVENT_TYPE, str]],
) -> AsyncIterator[str]:
    """Forward text immediately, retaining only a possible split tag."""
    pending = ""
    kind = EVENT_TYPE.TEXT
    async for event, chunk in generator:
        if event != EVENT_TYPE.TEXT:
            if event in (EVENT_TYPE.DONE, EVENT_TYPE.ERROR) and pending:
                yield eventStreamResponse(kind, pending)
                pending = ""
            yield eventStreamResponse(event, chunk)
            continue

        text = pending + chunk
        pending = ""
        start = 0
        while start < len(text):
            marker = "<think>" if kind == EVENT_TYPE.TEXT else "</think>"
            position = text.find(marker, start)
            if position < 0:
                # Only the last '<' can begin a partial marker.
                tail = text.rfind("<", max(start, len(text) - len(marker) + 1))
                end = len(text)
                if tail >= 0 and marker.startswith(text[tail:]):
                    pending = text[tail:]
                    end = tail
                if start < end:
                    yield eventStreamResponse(kind, text[start:end])
                break
            if position > start:
                yield eventStreamResponse(kind, text[start:position])
            kind = EVENT_TYPE.THINK if kind == EVENT_TYPE.TEXT else EVENT_TYPE.TEXT
            start = position + len(marker)

    if pending:
        yield eventStreamResponse(kind, pending)
