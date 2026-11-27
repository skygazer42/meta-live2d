/**
 * Copyright(c) Live2D Inc. All rights reserved.
 *
 * Use of this source code is governed by the Live2D Open Software license
 * that can be found at https://www.live2d.com/eula/live2d-open-software-license-agreement_en.html.
 */

import { CubismFramework, Option } from '@framework/live2dcubismframework';
import type { ResourceModel } from '@/lib/protocol';
import * as LAppDefine from './lappdefine';
import { LAppPal } from './lapppal';
import { LAppSubdelegate } from './lappsubdelegate';

export class LAppDelegate {
  private readonly subdelegate = new LAppSubdelegate();
  private readonly listeners = new AbortController();
  private frame?: number;

  public constructor(private readonly canvas: HTMLCanvasElement) {}

  public initialize(): void {
    const option = new Option();
    option.logFunction = LAppPal.printMessage;
    option.loggingLevel = LAppDefine.CubismLoggingLevel;
    CubismFramework.startUp(option);
    CubismFramework.initialize();
    if (!this.subdelegate.initialize(this.canvas)) {
      throw new Error('Live2D requires WebGL 2');
    }

    const { signal } = this.listeners;
    this.canvas.addEventListener('pointerdown', event => {
      this.subdelegate.onPointBegan(event.clientX, event.clientY);
    }, { signal });
    document.addEventListener('pointermove', event => {
      this.subdelegate.onPointMoved(event.clientX, event.clientY);
    }, { signal });
    document.addEventListener('pointerup', event => {
      this.subdelegate.onPointEnded(event.clientX, event.clientY);
    }, { signal });
    document.addEventListener('pointercancel', event => {
      this.subdelegate.onPointEnded(event.clientX, event.clientY);
    }, { signal });
  }

  public changeCharacter(
    character: ResourceModel,
    signal: AbortSignal,
    getMouthOpen: () => number,
    onReady: () => void,
    onError: (error: Error) => void
  ): void {
    this.subdelegate.getLive2DManager().changeCharacter(character, signal, getMouthOpen, onReady, onError);
  }

  public run(onError: (error: Error) => void): void {
    const render = () => {
      try {
        LAppPal.updateTime();
        this.subdelegate.update();
        if (!this.listeners.signal.aborted) this.frame = requestAnimationFrame(render);
      } catch (error) {
        onError(error instanceof Error ? error : new Error(String(error)));
      }
    };
    this.frame = requestAnimationFrame(render);
  }

  public release(): void {
    if (this.listeners.signal.aborted) return;
    this.listeners.abort();
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);

    const gl = this.subdelegate.getGlManager().getGl();
    this.subdelegate.release();
    if (CubismFramework.isInitialized()) CubismFramework.dispose();
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
