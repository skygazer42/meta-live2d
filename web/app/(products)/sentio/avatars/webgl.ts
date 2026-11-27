import { getSrcPath } from '@/lib/path';
import { loadImage } from '@/lib/utils/load-image';
import { AVATARS, type RendererOptions } from './catalog';

const SIZE = 320;
const layers = {
    arm: [202, 155, 112, 126],
    body: [0, 0, SIZE, SIZE],
    eyes: [91, 112, 133, 36],
    mouth: [133, 151, 49, 33],
} as const;
type Layer = keyof typeof layers;

function compile(gl: WebGLRenderingContext, type: number, source: string) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('Could not allocate the WebGL shader');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
    const message = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(message || 'Could not compile the WebGL shader');
}

export async function mount({ container, character, signal, getMouthOpen, onReady, onError }: RendererOptions) {
    if (character.resource_id !== AVATARS.webgl.defaultCharacter.resource_id) {
        throw new Error('Unknown WebGL character');
    }

    const canvas = document.createElement('canvas');
    canvas.className = 'block size-full';
    canvas.addEventListener('webglcontextlost', () => onError(new Error('WebGL context was lost')), { signal });
    const gl = canvas.getContext('webgl', { alpha: true });
    if (!gl) throw new Error('WebGL is unavailable');
    container.appendChild(canvas);

    let frame = 0;
    let observer: ResizeObserver | undefined;
    let program: WebGLProgram | null = null;
    let buffer: WebGLBuffer | null = null;
    const textures = new Map<Layer, WebGLTexture>();
    signal.addEventListener('abort', () => {
        cancelAnimationFrame(frame);
        observer?.disconnect();
        for (const texture of textures.values()) gl.deleteTexture(texture);
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        canvas.remove();
    }, { once: true });

    program = gl.createProgram();
    buffer = gl.createBuffer();
    if (!program || !buffer) throw new Error('Could not initialize the WebGL character');

    const vertex = compile(gl, gl.VERTEX_SHADER, `
        attribute vec2 corner;
        uniform vec2 viewport;
        uniform vec2 origin;
        uniform vec2 anchor;
        uniform vec4 box;
        uniform float angle;
        uniform float scale;
        varying vec2 uv;
        void main() {
            uv = corner;
            vec2 local = box.xy + corner * box.zw - anchor;
            float c = cos(angle);
            float s = sin(angle);
            vec2 point = origin + scale * (mat2(c, s, -s, c) * local + anchor);
            gl_Position = vec4(point / viewport * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
        }
    `);
    gl.attachShader(program, vertex);
    gl.deleteShader(vertex);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, `
        precision mediump float;
        uniform sampler2D textureLayer;
        varying vec2 uv;
        void main() { gl_FragColor = texture2D(textureLayer, uv); }
    `);
    gl.attachShader(program, fragment);
    gl.deleteShader(fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(program) || 'Could not link the WebGL program');
    }

    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const vertexCorner = gl.getAttribLocation(program, 'corner');
    gl.enableVertexAttribArray(vertexCorner);
    gl.vertexAttribPointer(vertexCorner, 2, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

    await Promise.all((Object.keys(layers) as Layer[]).map(async layer => {
        const path = getSrcPath(`sentio/characters/webgl/${character.resource_id}/${layer}.png`);
        const image = await loadImage(path, signal);
        signal.throwIfAborted();
        const texture = gl.createTexture();
        if (!texture) throw new Error(`Could not allocate the ${layer} texture`);
        textures.set(layer, texture);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    }));
    signal.throwIfAborted();

    const viewport = gl.getUniformLocation(program, 'viewport');
    const origin = gl.getUniformLocation(program, 'origin');
    const scale = gl.getUniformLocation(program, 'scale');
    const box = gl.getUniformLocation(program, 'box');
    const anchor = gl.getUniformLocation(program, 'anchor');
    const angle = gl.getUniformLocation(program, 'angle');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let scaleFactor = 0;
    let waveStart = -Infinity;
    let firstFrame = true;

    canvas.addEventListener('pointerdown', () => { waveStart = performance.now(); }, { signal });
    const resize = () => {
        const ratio = Math.min(window.devicePixelRatio, 2);
        canvas.width = Math.max(1, Math.round(container.clientWidth * ratio));
        canvas.height = Math.max(1, Math.round(container.clientHeight * ratio));
        scaleFactor = Math.min(canvas.width, canvas.height) * 0.96 / SIZE;
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(viewport, canvas.width, canvas.height);
        gl.uniform1f(scale, scaleFactor);
    };
    observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    const draw = (layer: Layer, vertical = 1, rotation = 0, pivotX = 0, pivotY = 0) => {
        const [x, y, width, height] = layers[layer];
        gl.bindTexture(gl.TEXTURE_2D, textures.get(layer)!);
        gl.uniform4f(box, x, y + height * (1 - vertical) / 2, width, height * vertical);
        gl.uniform2f(anchor, pivotX, pivotY);
        gl.uniform1f(angle, rotation);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    const render = (now: number) => {
        const animate = !reducedMotion.matches;
        const elapsed = now - waveStart;
        const wave = animate && elapsed < 980 ? Math.sin(elapsed / 94) * Math.sin(Math.PI * elapsed / 980) * 0.46 : 0;
        const bob = animate ? Math.sin(now / 640) * 2.6 : 0;
        const blink = animate ? Math.min(1, Math.abs((now + 400) % 4200 - 2100) / 80 + 0.12) : 1;
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform2f(origin, (canvas.width - SIZE * scaleFactor) / 2, (canvas.height - SIZE * scaleFactor) / 2 + bob * scaleFactor);
        draw('arm', 1, wave, 214, 224);
        draw('body');
        draw('eyes', blink);
        draw('mouth', 0.17 + 0.83 * getMouthOpen());
        if (firstFrame && container.clientWidth && container.clientHeight) {
            firstFrame = false;
            onReady();
        }
        if (!signal.aborted) frame = requestAnimationFrame(render);
    };
    frame = requestAnimationFrame(render);
}
