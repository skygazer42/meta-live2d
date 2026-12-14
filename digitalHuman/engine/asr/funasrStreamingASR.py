import json
import asyncio
import websockets
from fastapi import WebSocket, WebSocketDisconnect
from starlette.websockets import WebSocketState
from digitalHuman.utils import logger
from digitalHuman.engine.builder import ASREngines
from digitalHuman.protocol import *
from digitalHuman.engine.engineBase import StreamBaseEngine

__all__ = ["FunasrStreamingAsr"]

#流式识别+一句话识别
@ASREngines.register("funasrStreaming")
class FunasrStreamingAsr(StreamBaseEngine):
    async def _task_send(self, adhWebsocket: WebSocket, funasrWebsocket: websockets.ClientConnection,
                         ended: asyncio.Event):
        """
        funasr server -> adh server -> adh web
        """
        text_send = ""
        text_send_2pass_online = ""
        try:
            while True:
                meg = await funasrWebsocket.recv()
                meg = json.loads(meg)
                if "mode" not in meg:
                    continue
                text = meg["text"]
                offline_msg_done = meg.get("is_final", False)
                if meg["mode"] == "online":
                    text_send += text
                elif meg["mode"] == "offline":
                    text_send += text
                    offline_msg_done = True
                else:
                    if meg["mode"] == "2pass-online":
                        text_send_2pass_online += text
                        text_send = text_send_2pass_online
                    else:
                        offline_msg_done = True
                        text_send = text
                if offline_msg_done:
                    # FunASR may end a sentence before the browser's silence timer.
                    if not ended.is_set():
                        await funasrWebsocket.send(json.dumps({"is_speaking": False}))
                    await funasrWebsocket.send(json.dumps({"is_speaking": True}))
                    ended.clear()
                    await WebSocketHandler.send_message(adhWebsocket, WS_SEND_ACTION_TYPE.ENGINE_FINAL_OUTPUT, text_send)
                    text_send = ""
                    text_send_2pass_online = ""
                else:
                    await WebSocketHandler.send_message(adhWebsocket, WS_SEND_ACTION_TYPE.ENGINE_PARTIAL_OUTPUT, text_send)
        except WebSocketDisconnect:
            logger.debug("adhWebsocket closed, task_send exit")
        except websockets.ConnectionClosed:
            logger.debug("funasrWebsocket closed, task_send exit")
        except Exception as e:
            logger.error(f"FunasrStreamingAsr task_send error: {e}")
            await WebSocketHandler.send_message(adhWebsocket, WS_SEND_ACTION_TYPE.ERROR, str(e))

    async def _task_recv(self, adhWebsocket: WebSocket, funasrWebsocket: websockets.ClientConnection,
                         mode: str, ended: asyncio.Event):
        """
        adh web -> adh server -> funasr server
        """
        try:
            message = json.dumps(
                {
                    "mode": mode,
                    "chunk_size": [5, 10, 5], # chunk_size: 60 * 10 ms. 左看300ms, 右看300ms
                    "chunk_interval": 10,
                    "encoder_chunk_look_back": 4,
                    "decoder_chunk_look_back": 0,
                    "wav_name": "adh",
                    "is_speaking": True,
                    "hotwords": "",
                    "itn": True,
                }
            )
            await funasrWebsocket.send(message)
            await WebSocketHandler.send_message(adhWebsocket, WS_SEND_ACTION_TYPE.ENGINE_STARTED)
            while True:
                action, payload = await WebSocketHandler.recv_message(adhWebsocket)
                match action:
                    case WS_RECV_ACTION_TYPE.PING:
                        await WebSocketHandler.send_message(adhWebsocket, WS_SEND_ACTION_TYPE.PONG.value, b"")
                    case WS_RECV_ACTION_TYPE.ENGINE_START:
                        raise RuntimeError("FunasrStreamingAsr already started")
                    case WS_RECV_ACTION_TYPE.ENGINE_PARTIAL_INPUT:
                        await funasrWebsocket.send(payload)
                    case WS_RECV_ACTION_TYPE.ENGINE_FINAL_INPUT:
                        if ended.is_set():
                            continue
                        ended.set()
                        await funasrWebsocket.send(json.dumps({"is_speaking": False}))
                        # The final binary frame also flushes engines waiting for audio.
                        await funasrWebsocket.send(payload)
                    case WS_RECV_ACTION_TYPE.ENGINE_STOP:
                        await WebSocketHandler.send_message(adhWebsocket, WS_SEND_ACTION_TYPE.ENGINE_STOPPED)
                        return
                    case _:
                        raise RuntimeError(f"FunasrStreamingAsr task_recv error: {action} not found")
        except WebSocketDisconnect:
            logger.debug("adhWebsocket closed, task_recv exit")
        except Exception as e:
            logger.error(f"FunasrStreamingAsr task_recv error: {e}")
            await WebSocketHandler.send_message(adhWebsocket, WS_SEND_ACTION_TYPE.ERROR, str(e))

    async def run(self, websocket: WebSocket, **kwargs) -> None:
        # 参数校验
        paramters = self.checkParameter(**kwargs)
        API_URL = paramters["api_url"]
        MODE = paramters["mode"]
        await WebSocketHandler.send_message(websocket, WS_SEND_ACTION_TYPE.ENGINE_INITIALZING)
        # 连接服务器
        async with websockets.connect(API_URL, subprotocols=["binary"], ping_interval=None) as funasrWebsocket:
            ended = asyncio.Event()
            tasks = [
                asyncio.create_task(self._task_recv(websocket, funasrWebsocket, MODE, ended)),
                asyncio.create_task(self._task_send(websocket, funasrWebsocket, ended)),
            ]
            try:
                done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                for task in done:
                    task.result()
            finally:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
                if (websocket.client_state == WebSocketState.CONNECTED and
                        websocket.application_state == WebSocketState.CONNECTED):
                    await websocket.close()
