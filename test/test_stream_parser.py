from unittest import IsolatedAsyncioTestCase

from digitalHuman.protocol import EVENT_TYPE, eventStreamResponse, eventStreamText, eventStreamThink
from digitalHuman.utils.streamParser import resonableStreamingParser


async def chunks(*items):
    for item in items:
        yield item if isinstance(item, tuple) else (EVENT_TYPE.TEXT, item)


class StreamParserTests(IsolatedAsyncioTestCase):
    async def test_first_plain_character_does_not_wait_for_another_chunk(self):
        async def source():
            yield EVENT_TYPE.TEXT, "你"
            self.fail("read ahead before emitting text")

        events = resonableStreamingParser(source())
        self.assertEqual(await anext(events), eventStreamText("你"))
        await events.aclose()

    async def test_tags_split_at_every_position(self):
        text = "前<think>one</think>中<think>two</think>后"
        splits = [(text[:i], text[i:]) for i in range(len(text) + 1)]
        for parts in [*splits, tuple(text)]:
            with self.subTest(parts=parts):
                events = [event async for event in resonableStreamingParser(chunks(*parts))]
                self.assertEqual(self._merge_segments(events), [
                    ["event: TEXT", "前"], ["event: THINK", "one"], ["event: TEXT", "中"],
                    ["event: THINK", "two"], ["event: TEXT", "后"],
                ])

    def _merge_segments(self, events):
        merged = []
        for event in events:
            kind, data = event.removesuffix("\n\n").split("\ndata: ")
            self.assertTrue(data)
            if merged and merged[-1][0] == kind:
                merged[-1][1] += data
            else:
                merged.append([kind, data])
        return merged

    async def test_incomplete_or_literal_markup_is_not_dropped(self):
        for raw in ("<", "a<th", "a<b>c", "a<>b", "<think>abc</thi", "<think>x</think>y<th"):
            with self.subTest(raw=raw):
                items = [event async for event in resonableStreamingParser(chunks(raw))]
                self.assertEqual("".join(item.split("data: ")[1][:-2] for item in items),
                                 raw.replace("<think>", "").replace("</think>", ""))

    async def test_preserves_event_types_and_flushes_before_terminal_event(self):
        source = chunks("", "ab<th", (EVENT_TYPE.MESSAGE_ID, "id"), "ink>c", "</th",
                        (EVENT_TYPE.DONE, "Done"))
        self.assertEqual([item async for item in resonableStreamingParser(source)], [
            eventStreamText("ab"), eventStreamResponse(EVENT_TYPE.MESSAGE_ID, "id"),
            eventStreamThink("c"), eventStreamThink("</th"), eventStreamResponse(EVENT_TYPE.DONE, "Done"),
        ])
