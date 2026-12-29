import { useEffect, useRef } from 'react'
import './Orb.css'

const VERTEX = 'attribute vec2 a;varying vec2 v;void main(){v=a;gl_Position=vec4(a,0.,1.);}'
// A glass ball: three folded sine waves mixed into deep blue, blue, sky and a warm light. `t` moves them, `l` is loudness.
const FRAGMENT = `precision highp float;varying vec2 v;uniform float t;uniform float l;
float grain(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
void main(){
  float r=length(v)/(.9+.1*l);
  float e=1.-smoothstep(.955,.97,r);
  if(e<=0.){gl_FragColor=vec4(0.);return;}
  float z=sqrt(max(0.,1.-r*r));
  vec2 q=v/(1.+z*.55)*(1.35+.25*l);
  for(int i=1;i<4;i++){float k=float(i);q.x+=.42/k*sin(k*1.7*q.y+t*.16+k*1.3);q.y+=.42/k*sin(k*1.5*q.x-t*.13+k*2.1);}
  float a=.5+.5*sin(q.x*1.7+q.y*1.1);
  float b=.5+.5*sin(q.y*1.9-q.x*.8+1.4);
  vec3 c=mix(vec3(.02,.11,.42),vec3(.09,.38,.96),smoothstep(0.,.55,a));
  c=mix(c,vec3(.62,.85,1.),smoothstep(.45,1.,a)*.95);
  c=mix(c,mix(vec3(1.,.93,.88),vec3(1.,.56,.36),smoothstep(.75,1.,b)),smoothstep(.62,1.,b)*smoothstep(.28,.72,a)*.92);
  c+=pow(max(0.,dot(normalize(vec3(v,z)),normalize(vec3(-.45,.65,.6)))),9.)*.38;
  c*=mix(.72,1.05,smoothstep(0.,.6,z));
  c+=(grain(v*900.+fract(t))-.5)*.055;
  gl_FragColor=vec4(clamp(c,0.,1.)*e,e);
}`
const MAX_SIZE = 800 // pixels: cheap phones draw every one of them, every frame
const SPEED = { idle: 1.4, listening: 1.4, speaking: 3, thinking: 6 }

function createPainter(canvas) {
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' })
  if (!gl) return null
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const place = gl.getAttribLocation(program, 'a')
  gl.enableVertexAttribArray(place)
  gl.vertexAttribPointer(place, 2, gl.FLOAT, false, 0, 0)
  const time = gl.getUniformLocation(program, 't')
  const loud = gl.getUniformLocation(program, 'l')
  return {
    draw(t, level) {
      const size = Math.min(MAX_SIZE, Math.round(canvas.clientWidth * Math.min(2, window.devicePixelRatio || 1)))
      if (!size) return
      if (canvas.width !== size) canvas.width = canvas.height = size
      gl.viewport(0, 0, size, size)
      gl.uniform1f(time, t)
      gl.uniform1f(loud, level)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
    free: () => gl.getExtension('WEBGL_lose_context')?.loseContext(),
  }
}

/**
 * The interviewer: a slowly moving glass ball. Without WebGL it is the still CSS ball behind it.
 * `mode` = idle, speaking, listening or thinking. `levelRef.current()` = how loud the voice is now, 0 to 1.
 */
export function Orb({ mode = 'idle', levelRef, className = '' }) {
  const boxRef = useRef(null)
  const modeRef = useRef(mode)
  useEffect(() => { modeRef.current = mode }, [mode])

  useEffect(() => {
    // A canvas of its own for each run: a context that was given back can't be used again.
    const box = boxRef.current
    const canvas = document.createElement('canvas')
    box.append(canvas)
    const painter = createPainter(canvas)
    if (!painter) { canvas.remove(); return }
    canvas.addEventListener('webglcontextlost', () => canvas.remove())

    const calm = window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0
    let visible = false
    let last = 0
    let time = 20
    let speed = SPEED.idle
    let level = 0
    const step = (now) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      speed += (SPEED[modeRef.current] - speed) * Math.min(1, dt * 3)
      time += dt * speed
      const heard = modeRef.current === 'speaking' || modeRef.current === 'listening' ? levelRef?.current?.() || 0 : 0
      level += (heard - level) * Math.min(1, dt * (heard > level ? 16 : 7))
      painter.draw(time, level)
      frame = requestAnimationFrame(step)
    }
    const run = () => {
      cancelAnimationFrame(frame)
      if (calm.matches) painter.draw(time, 0)
      else if (visible) { last = performance.now(); frame = requestAnimationFrame(step) }
    }
    const watch = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; run() })
    const resized = new ResizeObserver(() => painter.draw(time, level))
    watch.observe(box)
    resized.observe(box)
    calm.addEventListener('change', run)
    return () => {
      cancelAnimationFrame(frame)
      watch.disconnect()
      resized.disconnect()
      calm.removeEventListener('change', run)
      canvas.remove()
      painter.free()
    }
  }, [levelRef])

  return <div className={`orb ${className}`} ref={boxRef} aria-hidden="true" />
}
