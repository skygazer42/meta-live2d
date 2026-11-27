/**
 * Copyright(c) Live2D Inc. All rights reserved.
 *
 * Use of this source code is governed by the Live2D Open Software license
 * that can be found at https://www.live2d.com/eula/live2d-open-software-license-agreement_en.html.
 */

import { loadImage } from '@/lib/utils/load-image';
import { LAppGlManager } from './lappglmanager';

export class LAppTextureManager {
  private readonly textures = new Set<WebGLTexture>();
  private glManager: LAppGlManager;

  public async load(path: string, signal: AbortSignal): Promise<WebGLTexture> {
    const image = await loadImage(path, signal);
    signal.throwIfAborted();
    const gl = this.glManager.getGl();
    const texture = gl.createTexture();
    if (!texture) throw new Error(`Could not create texture for ${path}`);

    this.textures.add(texture);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return texture;
  }

  public release(): void {
    for (const texture of this.textures) this.glManager.getGl().deleteTexture(texture);
    this.textures.clear();
  }

  public setGlManager(manager: LAppGlManager): void {
    this.glManager = manager;
  }
}
