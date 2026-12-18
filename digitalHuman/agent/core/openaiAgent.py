# -*- coding: utf-8 -*-
'''
@File    :   openaiAgnet.py
@Author  :   一力辉 
'''

from contextlib import aclosing

from ..builder import AGENTS
from ..agentBase import BaseAgent
from digitalHuman.protocol import *
from digitalHuman.utils import logger, resonableStreamingParser
from digitalHuman.core import OpenaiLLM

__all__ = ["OpenaiApiAgent"]

@AGENTS.register("OpenAI")
class OpenaiApiAgent(BaseAgent):
    async def run(
        self, 
        user: UserDesc,
        input: TextMessage, 
        streaming: bool = True,
        conversation_id: str = "",
        context_messages: tuple[RoleMessage, ...] = (),
        **kwargs
    ):
        try:
            if not isinstance(input, TextMessage):
                raise RuntimeError("OpenAI Agent only support TextMessage")
            # 参数校验
            paramters = self.checkParameter(**kwargs)
            API_URL = paramters["base_url"]
            API_KEY = paramters["api_key"]
            API_MODEL = paramters["model"]

            coversaiotnIdRequire = False if conversation_id else True
            if coversaiotnIdRequire:
                conversation_id = await self.createConversation()
                yield eventStreamConversationId(conversation_id)

            async def generator():
                messages = [*context_messages, RoleMessage(role=ROLE_TYPE.USER, content=input.data)]
                async with aclosing(OpenaiLLM.chat(
                    base_url=API_URL,
                    api_key=API_KEY,
                    model=API_MODEL,
                    messages=messages,
                    **({"max_tokens": 768} if context_messages else {}),
                )) as chunks:
                    async for chunk in chunks:
                        if not chunk or not chunk.choices:
                            continue
                        delta = chunk.choices[0].delta.model_dump()
                        if delta.get("reasoning_content"):
                            yield EVENT_TYPE.THINK, delta["reasoning_content"]
                        elif delta.get("content"):
                            yield EVENT_TYPE.TEXT, delta["content"]

            async with aclosing(generator()) as chunks:
                async with aclosing(resonableStreamingParser(chunks)) as events:
                    async for event in events:
                        yield event
            yield eventStreamDone()
        except Exception as e:
            logger.error(f"[OpenaiApiAgent] Exception: {e}", exc_info=True)
            yield eventStreamError(str(e))
