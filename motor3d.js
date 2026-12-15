const motorViewerReady = (async () => {
  // Encontra a área de renderização e cria os canvases usados pelos renderizadores.
  const host = document.querySelector('.motor-wrap');
  if (!host) return;
  const canvas = document.createElement('canvas');
  canvas.id = 'motor3d';
  canvas.setAttribute('aria-label', 'Modelo 3D interativo de um motor elétrico industrial');
  host.append(canvas);
  const ctx = canvas.getContext('2d');
  const glCanvas = document.createElement('canvas');
  glCanvas.id = 'motor3dgl';
  glCanvas.setAttribute('aria-label', 'Visualização 3D detalhada do motor');
  host.append(glCanvas);
  const gl = glCanvas.getContext('webgl', { alpha: true, antialias: true, preserveDrawingBuffer: false });
  const stage = document.querySelector('#stage');
  const partCards = document.querySelectorAll('.part-card');
  const meshCards = new Map([...partCards].filter(card => card.dataset.mesh).map(card => [card.dataset.mesh, card]));
  let yaw = -.69, pitch = .20, zoom = 1, dragging = false, moved = false, sx = 0, sy = 0, lx = 0, ly = 0;
  const pointers = new Map();
  let pinchDistance = 0;
  const status = document.createElement('span');
  status.className = 'model-status';
  status.setAttribute('role', 'status');
  status.textContent = '';
  host.append(status);

  // Aguarda o modelo local antes de iniciar a renderização.
  let model;
  const selectedMotor = motorId;
  const isIC611 = selectedMotor === 'w60-ic611';
  const groupedParts = selectedMotor !== 'w22';
  try {
    model = await carregarMotorW22(`./motor-${selectedMotor}.glb`)
  }
  catch (error) {
    status.classList.add('model-error');
    status.textContent = 'Falha ao carregar o modelo 3D. Verifique a conexão e recarregue a página.';
    console.error(error);
    return
  }
  status.remove();
  const { surfaces, offsets, floor, exteriorParts, centerY, explodedCenterY } = model;

  // Mapeia as malhas do modelo para os componentes selecionáveis na interface.
  const componentForMesh = {
    housing: 'casing',
    'cooling-fins': 'casing',
    'mounting-base': 'base',
    'temperature-sensors': 'sensors',
    stator: 'stator',
    windings: 'stator',
    'internal-air': 'fan',
    rotor: 'rotor',
    shaft: 'shaft',
    'front-bearing': 'bearings',
    'rear-bearing': 'bearings',
    'front-shield': 'endcaps',
    'rear-shield': 'endcaps',
    'air-deflector': 'fan',
    fan: 'fan',
    fanGuard: 'fanGuard',
    'fan-cover': 'fan',
    terminal: 'terminal',
    terminalLid: 'terminal',
    'terminal-box': 'terminal',
    'terminal-lid': 'terminal',
    terminals: 'terminal',
    bearingL: 'bearings',
    bearingR: 'bearings',
    endcapL: 'endcaps',
    endcapR: 'endcaps'
  };
  if (isIC611) {
    for (const [id, , parts] of ic611Groups) {
      for (const part of parts) componentForMesh[part] = id;
    }
  }

  function meshIsSelected(part, selected, meshId = window.selectedMeshId) {
    if (meshId) return part === meshId;
    return selected != null && componentForMesh[part] != null && componentForMesh[part] === selected;
  }

  // As peças externas podem ficar translúcidas para expor o interior do motor.
  const shellParts = isIC611 ? exteriorParts : new Set(['housing', 'fanGuard', 'endcapL', 'endcapR']);
  const ventilationShellParts = new Set(['air-deflector', 'fan-cover']);
  if (selectedMotor === 'w50') {
    for (const part of ['cooling-fins', 'front-shield', 'rear-shield', 'terminal-box', 'terminal-lid']) shellParts.add(part);
    shellParts.add('mounting-base');
    for (const part of ventilationShellParts) shellParts.add(part);
  }
  const internalComponents = new Set();
  if (isIC611) {
    for (const part of Object.keys(offsets)) {
      if (!shellParts.has(part)) internalComponents.add(componentForMesh[part]);
    }
  }
  const hiddenCoreParts = new Set(isIC611 ? ['rotor', 'stator', 'windings'] : ['rotor', 'stator']);
  function isInternalSelection(selected, meshId = window.selectedMeshId) {
    if (isIC611) return meshId ? !shellParts.has(meshId) : internalComponents.has(selected);
    if (selectedMotor === 'w50' && ventilationShellParts.has(meshId)) return false;
    return ['stator', 'rotor', 'shaft', 'bearings', 'fan'].includes(selected)
      || (selectedMotor === 'w50' && (selected === 'sensors' || (selected === 'terminal' && meshId === 'terminals')));
  }
  function respectsInternalDepth(selected, meshId = window.selectedMeshId) {
    // No W60 IC611, só o eixo e os sensores selecionados aparecem através de peças internas.
    if (isIC611) return selected !== 'shaft' && selected !== 'sensors';
    if (selectedMotor === 'w22' && selected === 'fan') return true;
    if (selectedMotor === 'w50' && ((selected === 'fan' && (!meshId || meshId === 'fan')) || meshId === 'terminals')) return true;
    return selected === 'stator' || selected === 'rotor' || selected === 'bearings' || selected === 'heat-exchanger';
  }
  function isInspectionCover(part, selected) {
    return shellParts.has(part) || (selected === 'rotor' && componentForMesh[part] === 'stator');
  }
  const colorCache = new Map();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let explosion = Number(stage.classList.contains('exploded'));
  let cutaway = Number(stage.classList.contains('internal'));
  let transition = null;

  // Interpola as transições entre as vistas montada, explodida e interna.
  function advanceView(now) {
    if (!transition) return;
    const { start, duration, from, to, fromCut, toCut } = transition;
    const t = reducedMotion.matches ? 1 : Math.min(1, Math.max(0, (now - start) / duration));
    const ease = t * t * (3 - 2 * t);
    explosion = from + (to - from) * ease;
    cutaway = fromCut + (toCut - fromCut) * ease;
    if (t === 1) {
      explosion = to;
      cutaway = toCut;
      transition = null
    }
  }

  function changeView() {
    const now = performance.now();
    advanceView(now);
    const to = Number(stage.classList.contains('exploded'));
    const toCut = Number(stage.classList.contains('internal'));
    if (transition?.to === to && transition.toCut === toCut) return;
    const distance = Math.max(Math.abs(to - explosion), Math.abs(toCut - cutaway));
    transition = distance ? { start: now, duration: 850 * distance, from: explosion, to, fromCut: cutaway, toCut } : null;
    scheduleDraw();
  }

  function partOffset(part) {
    return explosion === 0 ? zeroOffset : offsets[part].map(value => value * explosion);
  }

  function framing(w, h) {
    if (isIC611) return Math.min(w / (4.8 + 7.3 * explosion), h / (3.9 + 4 * explosion)) * zoom;
    if (selectedMotor === 'w50') return Math.min(w / (4.55 + 5.65 * explosion), h / (3.45 + 1.8 * explosion)) * zoom;
    return Math.min(w / (4.55 + 8.45 * explosion), h / (3.45 + .20 * explosion)) * zoom;
  }
  function viewCenterY() {
    const assembledCenterY = isIC611 ? centerY : 0;
    return groupedParts ? assembledCenterY + (explodedCenterY - assembledCenterY) * explosion : assembledCenterY;
  }
  function viewYaw() {
    // Aproxima a vista lateral para distinguir as peças alinhadas ao eixo.
    return yaw + (groupedParts ? .37 * explosion : 0);
  }

  function transparent(part, selected, xray) {
    if (groupedParts || respectsInternalDepth(selected)) return (xray || cutaway > 0) && isInspectionCover(part, selected);
    if (xray && !meshIsSelected(part, selected)) return true;
    return cutaway > 0 && shellParts.has(part);
  }

  const otherPartsOpacity = .22;
  function hasExplodedSelection(selected) {
    return Boolean(selected) && stage.classList.contains('exploded');
  }

  function drawShaftOverlay(gl, opacity, draw) {
    // Libera a profundidade apenas na silhueta do eixo e preserva a oclusão entre as suas faces.
    gl.depthMask(true);
    gl.colorMask(false, false, false, false);
    gl.depthFunc(gl.ALWAYS);
    gl.depthRange(1, 1);
    draw();
    gl.depthRange(0, 1);
    gl.depthFunc(gl.LEQUAL);
    gl.colorMask(true, true, true, true);
    gl.disable(gl.BLEND);
    gl.uniform1f(opacity, 1);
    draw();
  }

  let drawQueued = false;

  // Agrupa os pedidos de desenho em um único quadro de animação.
  function scheduleDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => {
      drawQueued = false;
      advanceView(performance.now());
      draw();
      if (transition) scheduleDraw()
    })
  }
  let glProgram = null, glParts = [];
  // A luz ilumina o motor de cima e pela esquerda. O mapa de sombras registra
  // a superfície mais alta de cada raio e é compartilhado pelas peças e pelo chão.
  // Os shaders seguintes cuidam da iluminação e dos materiais no WebGL.
  const lightProjection = `
    uniform vec3 lightBounds;
    vec2 lightUV(vec3 p) {
      return vec2(p.x + .42*p.y, p.z - .32*p.y)/lightBounds.xy + .5;
    }
  `;
  const studioVertex = `
    attribute vec3 p, n, c;
    uniform vec2 viewport;
    uniform float scale, yaw, pitch, centerY, depthBias;
    uniform vec3 offset;
    varying vec3 world, local, normal, tint;
    void main() {
      local=p; world=p+offset; normal=n; tint=c;
      float cy=cos(yaw), sy=sin(yaw), cp=cos(pitch), sp=sin(pitch);
      float x=world.x*cy-world.z*sy, z=world.x*sy+world.z*cy;
      float height=world.y-centerY;
      float y=height*cp-z*sp, depth=height*sp+z*cp;
      float w=1.0-depth*.033;
      gl_Position=vec4(vec2(x,y)*2.0*scale/viewport,-depth*.065-depthBias*w,w);
    }
  `;
  const studioFragment = `
    precision highp float;
    varying vec3 world, local, normal, tint;
    uniform float opacity, selected, floorPass, metallic, roughness;
    uniform vec3 eye;
    uniform sampler2D shadowMap, grainMap;
    ${lightProjection}
    float shadowAt(float radius){
      vec2 uv=lightUV(world);
      float h=texture2D(shadowMap,uv).r*lightBounds.z-2.0;
      float spread=max(radius*.52,radius*max(0.0,h-world.y));
      float sum=0.0;
      for(int i=0;i<12;i++){
        float f=float(i)+.5;
        vec2 tap=vec2(cos(f*2.4),sin(f*2.4))*sqrt(f/12.0);
        float depth=texture2D(shadowMap,uv+tap*spread/lightBounds.xy).r*lightBounds.z-2.0;
        sum+=smoothstep(.028,.065,depth-world.y);
      }
      return sum/12.0;
    }
    // Painéis de luz amplos criam reflexos contínuos nas superfícies metálicas curvas.
    vec3 reflection(vec3 r,float metal){
      float sky=smoothstep(-.46,.65,r.y);
      vec3 ambient=mix(vec3(.09,.12,.16),vec3(.66,.75,.86),sky);
      float softbox=pow(max(0.0,dot(r,normalize(vec3(-.48,.8,.58)))),mix(6.0,15.0,metal));
      float strip=exp(-pow((r.y-.36)*5.8,2.0))*smoothstep(-.45,.45,r.z);
      return ambient+vec3(1.14,1.03,.91)*softbox+vec3(.91,.98,1.0)*strip;
    }
    void main(){
      if(floorPass>.5){
        float contact=exp(-pow(world.x/1.07,4.0)-pow((abs(world.z)-.56)/.18,2.0));
        float ambient=exp(-dot(world.xz*vec2(.79,1.15),world.xz*vec2(.79,1.15)));
        gl_FragColor=vec4(.115,.16,.21,min(.76,shadowAt(.13)*.35+contact*.36+ambient*.16));
        return;
      }
      vec3 v=normalize(eye-world*.033), n=normalize(normal);
      if(dot(n,v)<0.0)n=-n;
      bool paint=tint.b>tint.r*1.5 && tint.b>tint.g*1.12;
      float metal=metallic;
      vec2 uv=vec2(local.x+.63*local.z,local.y+.71*local.z)*7.0;
      vec3 grain=texture2D(grainMap,uv).rgb-.5;
      n=normalize(n+grain*(paint?.115:.027));
      vec3 albedo=tint;
      float visibility=1.0-shadowAt(.024);
      vec3 key=normalize(vec3(-.42,1.0,.32));
      float direct=max(dot(n,key),0.0)*visibility;
      vec3 reflected=reflection(reflect(-v,n),1.0-roughness);
      float fresnel=pow(1.0-max(0.0,dot(n,v)),4.0);
      vec3 diffuse=albedo*(.35+.18*n.y+.84*direct+.18*max(0.0,n.z))*(1.0-.82*metal);
      vec3 spec=reflected*mix(vec3(.072+.19*fresnel),albedo,metal)*(.63+.37*visibility);
      vec3 color=(diffuse+spec)*(1.0+grain.x*(paint?.095:.034));
      if(selected>.5)color=mix(color,vec3(.23,.76,.97),.44);
      gl_FragColor=vec4(color,opacity);
    }
  `;
  let studio, shadow, shadowTarget, ground, lastShadowMode, studioOutline;
  const shadowSize = 1024;
  const selectionOutlineWidth = 1.15;
  const zeroOffset = [0, 0, 0];

  // Cria programas e buffers WebGL reutilizados na cena.
  function programInfo(vertex, fragment, attributes, uniforms, context = gl) {
    const gl = context;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    const a = {}, u = {};
    for (const name of attributes) a[name] = gl.getAttribLocation(program, name);
    for (const name of uniforms) u[name] = gl.getUniformLocation(program, name);
    return { program, a, u };
  }
  function upload(data, context = gl) {
    const gl = context;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    return buffer;
  }

  // Cada contexto WebGL recebe os seus buffers das mesmas malhas do modelo.
  function modelBuffers(context) {
    return surfaces.map(surface => {
      const buffer = context.createBuffer(), indexBuffer = context.createBuffer();
      context.bindBuffer(context.ARRAY_BUFFER, buffer);
      context.bufferData(context.ARRAY_BUFFER, surface.vertices, context.STATIC_DRAW);
      context.bindBuffer(context.ELEMENT_ARRAY_BUFFER, indexBuffer);
      context.bufferData(context.ELEMENT_ARRAY_BUFFER, surface.indices, context.STATIC_DRAW);
      return { ...surface, buffer, indexBuffer, count: surface.indices.length };
    });
  }

  const featureEdgesByPart = new Map();
  function featureEdges(part) {
    if (featureEdgesByPart.has(part)) return featureEdgesByPart.get(part);
    const verticesByPosition = new Map(), positions = [], edges = new Map(), faceFlags = new Map();
    const smoothNormalDot = Math.cos(20 * Math.PI / 180);
    for (const surface of surfaces) {
      if (surface.part !== part) continue;
      const { vertices, indices } = surface;
      const vertexIds = new Uint32Array(vertices.length / 6);
      for (let i = 0; i < vertexIds.length; i++) {
        const position = [vertices[6 * i], vertices[6 * i + 1], vertices[6 * i + 2]];
        const key = position.map(value => Math.round(value * 1e5)).join(',');
        if (!verticesByPosition.has(key)) {
          verticesByPosition.set(key, positions.length);
          positions.push(position);
        }
        vertexIds[i] = verticesByPosition.get(key);
      }
      const flags = new Uint8Array(indices.length);
      faceFlags.set(surface, flags);
      for (let i = 0; i < indices.length; i += 3) {
        const ids = [vertexIds[indices[i]], vertexIds[indices[i + 1]], vertexIds[indices[i + 2]]];
        const [a, b, c] = ids.map(id => positions[id]);
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const length = Math.hypot(nx, ny, nz);
        if (!length) continue;
        const normal = [nx / length, ny / length, nz / length];
        for (let j = 0; j < 3; j++) {
          const from = ids[j], to = ids[(j + 1) % 3];
          const low = Math.min(from, to), high = Math.max(from, to);
          const key = low + ':' + high;
          const edge = edges.get(key);
          if (edge) {
            const dot = edge.normal[0] * normal[0] + edge.normal[1] * normal[1] + edge.normal[2] * normal[2];
            edge.sharp ||= (edge.from === from ? -dot : dot) < smoothNormalDot;
            edge.faces.push([flags, i + j]);
          } else edges.set(key, { low, high, from, normal, sharp: false, faces: [[flags, i + j]] });
        }
      }
    }
    // Conserva quinas e bordas abertas, omitindo as subdivisões das superfícies lisas.
    const lines = [];
    for (const edge of edges.values()) {
      if (!edge.sharp && edge.faces.length > 1) continue;
      lines.push(...positions[edge.low], ...positions[edge.high]);
      for (const [flags, index] of edge.faces) flags[index] = 1;
    }
    const geometry = { lines: new Float32Array(lines), faceFlags };
    featureEdgesByPart.set(part, geometry);
    return geometry;
  }
  function createOutlineRenderer(gl, vertex, uniforms) {
    const mask = programInfo(vertex, `precision mediump float;
      uniform vec2 maskValue;
      void main(){gl_FragColor=vec4(maskValue,0.0,1.0);}
    `, ['p'], [...uniforms, 'maskValue', 'depthBias'], gl);
    const outline = programInfo(`attribute vec2 p;
      varying vec2 uv;
      void main(){uv=p*.5+.5;gl_Position=vec4(p,0.0,1.0);}
    `, `precision highp float;
      uniform sampler2D maskTexture;
      uniform vec2 stepSize;
      varying vec2 uv;
      float sampleMask(vec2 direction){return texture2D(maskTexture,uv+direction*stepSize).r;}
      void main(){
        vec2 center=texture2D(maskTexture,uv).rg;
        float edge=0.0;
        for(int i=0;i<8;i++){
          float angle=float(i)*.78539816;
          edge=max(edge,sampleMask(vec2(cos(angle),sin(angle))));
        }
        gl_FragColor=vec4(0.0,0.0,0.0,max(center.g*.72,edge-center.r));
      }
    `, ['p'], ['maskTexture', 'stepSize'], gl);
    const quad = upload([-1, -1, 1, -1, -1, 1, 1, 1], gl);
    const framebuffer = gl.createFramebuffer(), texture = gl.createTexture(), depth = gl.createRenderbuffer();
    const edgeBuffers = new Map();
    const maskLimit = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
    let width = 0, height = 0, complete = false;
    return function drawOutline(target, { x, y, width: w, height: h }, radius, drawMask, drawEdges, sampling = 1) {
      const scale = Math.min(sampling, maskLimit / Math.max(w, h));
      const maskWidth = Math.max(1, Math.round(w * scale)), maskHeight = Math.max(1, Math.round(h * scale));
      gl.activeTexture(gl.TEXTURE2);
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      if (width !== maskWidth || height !== maskHeight) {
        width = maskWidth;
        height = maskHeight;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, width, height);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
        complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      }
      if (complete) {
        // A máscara guarda apenas os pixels visíveis da seleção.
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.viewport(0, 0, width, height);
        gl.scissor(0, 0, width, height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.useProgram(mask.program);
        gl.uniform1f(mask.u.depthBias, 0);
        drawMask(mask);
        gl.depthMask(false);
        gl.colorMask(false, true, false, false);
        gl.uniform1f(mask.u.depthBias, .0002);
        gl.uniform2f(mask.u.maskValue, 0, 1);
        drawEdges(mask, part => {
          if (!edgeBuffers.has(part)) {
            const { lines } = featureEdges(part);
            edgeBuffers.set(part, { buffer: upload(lines, gl), count: lines.length / 3 });
          }
          const { buffer, count } = edgeBuffers.get(part);
          gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
          gl.enableVertexAttribArray(mask.a.p);
          gl.vertexAttribPointer(mask.a.p, 3, gl.FLOAT, false, 0, 0);
          gl.drawArrays(gl.LINES, 0, count);
        });
        gl.colorMask(true, true, true, true);
        gl.depthMask(true);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.viewport(x, y, w, h);
      gl.scissor(x, y, w, h);
      if (complete) {
        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.depthMask(false);
        gl.useProgram(outline.program);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniform1i(outline.u.maskTexture, 2);
        gl.uniform2f(outline.u.stepSize, radius / w, radius / h);
        gl.bindBuffer(gl.ARRAY_BUFFER, quad);
        gl.enableVertexAttribArray(outline.a.p);
        gl.vertexAttribPointer(outline.a.p, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
        gl.enable(gl.DEPTH_TEST);
      }
      gl.activeTexture(gl.TEXTURE0);
    };
  }
  function materialTextures() {
    const noise = document.createElement('canvas');
    noise.width = noise.height = 128;
    const context = noise.getContext('2d'), pixels = context.createImageData(128, 128);
    let seed = 1357;
    for (let i = 0; i < pixels.data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      pixels.data[i] = i % 4 === 3 ? 255 : seed >>> 24;
    }
    context.putImageData(pixels, 0, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, noise);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.activeTexture(gl.TEXTURE0);
  }
  function initGlRenderer() {
    if (!gl) return;
    studio = programInfo(studioVertex, studioFragment, ['p', 'n', 'c'],
      ['viewport', 'scale', 'yaw', 'pitch', 'centerY', 'offset', 'eye', 'selected', 'opacity', 'floorPass', 'lightBounds', 'shadowMap', 'grainMap', 'metallic', 'roughness']);
    studioOutline = createOutlineRenderer(gl, studioVertex, ['viewport', 'scale', 'yaw', 'pitch', 'centerY', 'offset']);
    shadow = programInfo(`attribute vec3 p;uniform vec3 offset;varying float height;
      ${lightProjection}
      void main(){vec3 q=p+offset;height=(q.y+2.0)/lightBounds.z;gl_Position=vec4(lightUV(q)*2.0-1.0,1.0-2.0*height,1.0);}`,
      'precision highp float;varying float height;void main(){gl_FragColor=vec4(vec3(height),1.0);}', ['p'], ['offset', 'lightBounds']);
    glParts = modelBuffers(gl);
    const floorVertices = [];
    for (const [x, z] of [[-10, -7], [10, -7], [10, 7], [-10, -7], [10, 7], [-10, 7]])
      floorVertices.push(x, floor - .001, z, 0, 1, 0);
    ground = { buffer: upload(floorVertices), count: 6, rgb: [1, 1, 1], metal: 0, rough: 1 };
    materialTextures();
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, shadowSize, shadowSize, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, gl.NEAREST);
    for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE);
    shadowTarget = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, shadowSize, shadowSize);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('Shadow framebuffer incomplete');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    glProgram = studio.program;
    host.classList.add('gl-ready');
  }
  function renderPart(item, info, off) {
    gl.uniform3fv(info.u.offset, off);
    gl.bindBuffer(gl.ARRAY_BUFFER, item.buffer);
    gl.enableVertexAttribArray(info.a.p);
    gl.vertexAttribPointer(info.a.p, 3, gl.FLOAT, false, 24, 0);
    if (info === studio) {
      gl.enableVertexAttribArray(info.a.n);
      gl.vertexAttribPointer(info.a.n, 3, gl.FLOAT, false, 24, 12);
      gl.disableVertexAttribArray(info.a.c);
      gl.vertexAttrib3fv(info.a.c, item.rgb);
      gl.uniform1f(info.u.metallic, item.metal);
      gl.uniform1f(info.u.roughness, item.rough);
    }
    if (item.indexBuffer) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, item.indexBuffer);
      gl.drawElements(gl.TRIANGLES, item.count, gl.UNSIGNED_SHORT, 0);
    } else gl.drawArrays(gl.TRIANGLES, 0, item.count);
  }
  // Renderiza o modelo com materiais, iluminação e sombras.
  function drawGl() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    const d = Math.min(devicePixelRatio || 1, 2), pw = Math.round(w * d), ph = Math.round(h * d);
    if (glCanvas.width !== pw || glCanvas.height !== ph) {
      glCanvas.width = pw;
      glCanvas.height = ph
    }
    const exploded = explosion > 0, internal = cutaway > 0;
    const selected = document.querySelector('.part-card.active')?.dataset.card;
    const explodedSelection = hasExplodedSelection(selected);
    const xraySelection = isInternalSelection(selected);
    const inspection = !explodedSelection && (internal || xraySelection);
    const showSelectionThroughShell = inspection && !exploded && xraySelection && !respectsInternalDepth(selected);
    const scale = framing(w, h);
    const viewY = viewCenterY();
    const angle = viewYaw();
    const visibleParts = glParts.filter(item => exploded || explodedSelection || inspection || !hiddenCoreParts.has(item.part));
    const selectedParts = selected ? visibleParts.filter(item => meshIsSelected(item.part, selected)) : [];
    const isTranslucent = item => explodedSelection ? !meshIsSelected(item.part, selected) : inspection && isInspectionCover(item.part, selected);
    const lightBounds = [5.6 + 9.4 * explosion, 4.8 + (isIC611 ? 4 * explosion : 0), 6 + (isIC611 ? 2.2 * explosion : 0)];
    const shadowMode = explodedSelection
      ? `${explosion}/${selected}/${window.selectedMeshId || ''}`
      : `${explosion}/${inspection}/${isInspectionCover('stator', selected)}`;
    if (lastShadowMode !== shadowMode) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget);
      gl.viewport(0, 0, shadowSize, shadowSize);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(shadow.program);
      gl.uniform3fv(shadow.u.lightBounds, lightBounds);
      for (const item of glParts) if (!isTranslucent(item)) renderPart(item, shadow, partOffset(item.part));
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      lastShadowMode = shadowMode;
    }
    gl.viewport(0, 0, pw, ph);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(studio.program);
    const u = studio.u;
    gl.uniform1i(u.shadowMap, 0);
    gl.uniform1i(u.grainMap, 1);
    gl.uniform3fv(u.lightBounds, lightBounds);
    gl.uniform2f(u.viewport, w, h);
    gl.uniform1f(u.centerY, viewY);
    gl.uniform1f(u.scale, scale);
    gl.uniform1f(u.yaw, angle);
    gl.uniform1f(u.pitch, pitch);
    gl.uniform3f(u.eye, Math.sin(angle) * Math.cos(pitch), Math.sin(pitch), Math.cos(angle) * Math.cos(pitch));
    if (pitch > .015) {
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      gl.uniform1f(u.floorPass, 1);
      renderPart(ground, studio, zeroOffset);
    }
    gl.uniform1f(u.floorPass, 0);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    for (const translucent of [false, true]) {
      if (translucent) {
        if (explodedSelection) {
          // Mantém só a superfície translúcida mais próxima em cada ponto.
          gl.colorMask(false, false, false, false);
          for (const item of visibleParts) if (isTranslucent(item)) renderPart(item, studio, partOffset(item.part));
          gl.colorMask(true, true, true, true);
        }
        gl.enable(gl.BLEND);
        gl.depthMask(false);
      }
      gl.uniform1f(u.opacity, translucent ? (explodedSelection ? otherPartsOpacity : .13) : 1);
      for (const item of visibleParts) {
        if (isTranslucent(item) !== translucent) continue;
        gl.uniform1f(u.selected, meshIsSelected(item.part, selected) ? 1 : 0);
        renderPart(item, studio, partOffset(item.part));
      }
    }
    // Redesenha as peças que aparecem através da oclusão.
    if (showSelectionThroughShell) {
      gl.uniform1f(u.selected, 1);
      if (selected === 'shaft') {
        drawShaftOverlay(gl, u.opacity, () => {
          for (const item of selectedParts) renderPart(item, studio, partOffset(item.part));
        });
      } else {
        gl.disable(gl.DEPTH_TEST);
        gl.uniform1f(u.opacity, .83);
        for (const item of selectedParts) if (!groupedParts || !shellParts.has(item.part)) renderPart(item, studio, partOffset(item.part));
        gl.enable(gl.DEPTH_TEST);
      }
    }
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    if (selectedParts.length) {
      studioOutline(null, { x: 0, y: 0, width: pw, height: ph }, selectionOutlineWidth * d, mask => {
        gl.uniform2f(mask.u.viewport, w, h);
        gl.uniform1f(mask.u.scale, scale);
        gl.uniform1f(mask.u.yaw, angle);
        gl.uniform1f(mask.u.pitch, pitch);
        gl.uniform1f(mask.u.centerY, viewY);
        for (const item of explodedSelection || showSelectionThroughShell ? selectedParts : visibleParts) {
          const active = meshIsSelected(item.part, selected);
          if (inspection && isInspectionCover(item.part, selected) && !active) continue;
          gl.uniform2f(mask.u.maskValue, active ? 1 : 0, 0);
          renderPart(item, mask, partOffset(item.part));
        }
      }, (mask, drawEdges) => {
        for (const part of new Set(selectedParts.map(item => item.part))) {
          gl.uniform3fv(mask.u.offset, partOffset(part));
          drawEdges(part);
        }
      }, 2 / d);
    }
  }
  function resize() {
    const r = host.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(r.width * d));
    canvas.height = Math.max(1, Math.round(r.height * d));
    canvas.style.width = r.width + 'px';
    canvas.style.height = r.height + 'px';
    ctx.setTransform(d, 0, 0, d, 0, 0);
    draw()
  }
  // Projeta os vértices uma vez por superfície. A projeção é usada tanto na
  // seleção por clique quanto no renderizador 2D de compatibilidade.
  function projectScene(w, h) {
    const exploded = explosion > 0, internal = cutaway > 0;
    const selected = document.querySelector('.part-card.active')?.dataset.card;
    const inspection = internal || isInternalSelection(selected);
    const showAllParts = exploded || inspection || hasExplodedSelection(selected);
    const scale = framing(w, h);
    const viewY = viewCenterY();
    const angle = viewYaw();
    const cy = Math.cos(angle), sy = Math.sin(angle), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const result = [];
    for (const surface of surfaces) {
      const { part, vertices } = surface;
      if (!showAllParts && hiddenCoreParts.has(part) && selected !== part) continue;
      const off = partOffset(part), points = new Float32Array(vertices.length / 2);
      for (let i = 0, j = 0; i < vertices.length; i += 6, j += 3) {
        const x = vertices[i] + off[0], y = vertices[i + 1] + off[1] - viewY, z = vertices[i + 2] + off[2];
        const rz = x * sy + z * cy, depth = y * sp + rz * cp, k = scale / (1 - depth * .033);
        points[j] = w / 2 + (x * cy - z * sy) * k;
        points[j + 1] = h / 2 - (y * cp - rz * sp) * k;
        points[j + 2] = depth;
      }
      result.push({ surface, points });
    }
    return result;
  }
  let canvasMask, canvasOutline;
  function addFacePath(context, { points: p, a, b, c }) {
    context.moveTo(p[a], p[a + 1]);
    context.lineTo(p[b], p[b + 1]);
    context.lineTo(p[c], p[c + 1]);
    context.closePath();
  }
  function strokeFaceEdges({ points, a, b, c, edgeFlags, faceIndex }) {
    const corners = [a, b, c];
    ctx.beginPath();
    for (let j = 0; j < 3; j++) {
      if (!edgeFlags[faceIndex + j]) continue;
      const from = corners[j], to = corners[(j + 1) % 3];
      ctx.moveTo(points[from], points[from + 1]);
      ctx.lineTo(points[to], points[to + 1]);
    }
    ctx.stroke();
  }
  function drawCanvasOutline(faces, w, h) {
    canvasMask ??= document.createElement('canvas');
    canvasOutline ??= document.createElement('canvas');
    for (const buffer of [canvasMask, canvasOutline]) {
      if (buffer.width !== canvas.width || buffer.height !== canvas.height) {
        buffer.width = canvas.width;
        buffer.height = canvas.height
      }
      buffer.getContext('2d').clearRect(0, 0, buffer.width, buffer.height);
    }
    const mask = canvasMask.getContext('2d'), outline = canvasOutline.getContext('2d');
    mask.save();
    mask.scale(canvas.width / w, canvas.height / h);
    let selected;
    mask.beginPath();
    for (const face of faces) {
      if (!face.selected && face.alpha < 1) continue;
      if (face.selected !== selected) {
        mask.fill();
        mask.beginPath();
        selected = face.selected;
        mask.globalCompositeOperation = selected ? 'source-over' : 'destination-out';
      }
      addFacePath(mask, face);
    }
    mask.fill();
    mask.restore();
    const radius = selectionOutlineWidth * canvas.width / w;
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      outline.drawImage(canvasMask, radius * Math.cos(angle), radius * Math.sin(angle));
    }
    outline.globalCompositeOperation = 'destination-out';
    outline.drawImage(canvasMask, 0, 0);
    outline.globalCompositeOperation = 'source-over';
    ctx.drawImage(canvasOutline, 0, 0, w, h);
  }
  function draw() {
    if (glProgram) {
      drawGl();
      return
    }
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    const selected = document.querySelector('.part-card.active')?.dataset.card, faces = [];
    const explodedSelection = hasExplodedSelection(selected);
    const xraySelection = !explodedSelection && isInternalSelection(selected);
    const showSelectionThroughShell = xraySelection && !respectsInternalDepth(selected);
    for (const { surface, points } of projectScene(w, h)) {
      const { indices, vertices, part, rgb } = surface;
      const isSelected = meshIsSelected(part, selected);
      const edgeFlags = isSelected ? featureEdges(part).faceFlags.get(surface) : null;
      const translucent = (!isSelected || (groupedParts && xraySelection)) && transparent(part, selected, xraySelection);
      const hasXrayOpacity = isSelected && showSelectionThroughShell && part !== 'shaft';
      const alpha = explodedSelection ? (isSelected ? 1 : otherPartsOpacity)
        : translucent ? (cutaway > 0 ? 1 - .84 * cutaway : .2) : (hasXrayOpacity ? .83 : 1);
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
        if ((points[b] - points[a]) * (points[c + 1] - points[a + 1]) > (points[b + 1] - points[a + 1]) * (points[c] - points[a])) continue;
        const n = 2 * a + 3, level = Math.round(24 * (.49 + .58 * Math.max(0, -.4 * vertices[n] + .81 * vertices[n + 1] + .42 * vertices[n + 2])));
        const key = surface.name + ':' + level;
        if (!colorCache.has(key)) colorCache.set(key, 'rgb(' + rgb.map(v => Math.min(255, Math.round(v * 255 * level / 24))).join(',') + ')');
        faces.push({
          points, a, b, c, z: points[a + 2] + points[b + 2] + points[c + 2], alpha, selected: isSelected, edgeFlags, faceIndex: i,
          color: isSelected ? '#559fcb' : colorCache.get(key)
        });
      }
    }
    faces.sort((a, b) => Number(a.selected && showSelectionThroughShell) - Number(b.selected && showSelectionThroughShell) || a.z - b.z);
    ctx.strokeStyle = '#000';
    ctx.lineWidth = .65;
    for (const f of faces) {
      ctx.globalAlpha = f.alpha;
      ctx.fillStyle = f.color;
      ctx.beginPath();
      addFacePath(ctx, f);
      ctx.fill();
      if (f.edgeFlags && (f.edgeFlags[f.faceIndex] || f.edgeFlags[f.faceIndex + 1] || f.edgeFlags[f.faceIndex + 2])) {
        ctx.globalAlpha = 1;
        strokeFaceEdges(f);
      }
    }
    ctx.globalAlpha = 1;
    if (selected && faces.some(face => face.selected)) drawCanvasOutline(faces, w, h);
  }
  try { initGlRenderer() } catch (error) {
    console.warn('WebGL renderer unavailable; using canvas fallback.', error);
    glProgram = null
  }
  new ResizeObserver(resize).observe(host);
  resize();
  new MutationObserver(changeView).observe(stage, { attributes: true, attributeFilter: ['class'] });
  // Seleciona o canvas ativo e conecta gestos, seleção e controles do modelo.
  const dragCanvas = glProgram ? glCanvas : canvas;
  dragCanvas.addEventListener('pointerdown', e => {
    e.stopPropagation();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragCanvas.setPointerCapture(e.pointerId);
    if (pointers.size === 1) {
      dragging = true;
      moved = false;
      sx = lx = e.clientX;
      sy = ly = e.clientY
    } else if (pointers.size === 2) {
      dragging = false;
      const [a, b] = [...pointers.values()];
      pinchDistance = Math.hypot(a.x - b.x, a.y - b.y)
    }
  });
  dragCanvas.addEventListener('pointermove', e => {
    e.stopPropagation();
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()], distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDistance > 0) zoom = Math.max(.72, Math.min(1.55, zoom * distance / pinchDistance));
      pinchDistance = distance;
      moved = true;
      scheduleDraw();
      return
    }
    if (!dragging) return;
    yaw -= (e.clientX - lx) * .009;
    pitch = Math.max(-.55, Math.min(.55, pitch + (e.clientY - ly) * .006));
    lx = e.clientX;
    ly = e.clientY;
    if (Math.hypot(e.clientX - sx, e.clientY - sy) > 5) moved = true;
    scheduleDraw()
  });
  dragCanvas.addEventListener('pointerup', event => {
    event.stopPropagation();
    dragging = false;
    if (moved) return;
    const r = dragCanvas.getBoundingClientRect(), x = event.clientX - r.left, y = event.clientY - r.top;
    const selected = document.querySelector('.part-card.active')?.dataset.card;
    const inspection = !hasExplodedSelection(selected) && isInternalSelection(selected);
    const prioritizeOtherParts = inspection && !respectsInternalDepth(selected);
    // Durante a inspeção, a carcaça fica como opção de seleção em último caso.
    let pick = null, pickMesh = null, nearest = -Infinity,
      fallbackPick = null, fallbackMesh = null, fallbackDepth = -Infinity,
      shellPick = null, shellMesh = null, shellDepth = -Infinity;
    for (const { surface, points: p } of projectScene(r.width, r.height)) {
      const component = componentForMesh[surface.part];
      const shell = isInspectionCover(surface.part, selected);
      if (!inspection && cutaway > 0 && shell) continue;
      const ids = surface.indices;
      for (let i = 0; i < ids.length; i += 3) {
        const a = 3 * ids[i], b = 3 * ids[i + 1], c = 3 * ids[i + 2];
        const bx = p[b] - p[a], by = p[b + 1] - p[a + 1], cx = p[c] - p[a], cy = p[c + 1] - p[a + 1], det = bx * cy - by * cx;
        if (Math.abs(det) < .0001) continue;
        const u = ((x - p[a]) * cy - (y - p[a + 1]) * cx) / det, v = (bx * (y - p[a + 1]) - by * (x - p[a])) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const depth = (1 - u - v) * p[a + 2] + u * p[b + 2] + v * p[c + 2];
        if (inspection && shell) {
          if (depth > shellDepth) {
            shellDepth = depth;
            shellPick = component;
            shellMesh = surface.part
          }
          continue
        }
        if (prioritizeOtherParts && meshIsSelected(surface.part, selected)) {
          if (depth > fallbackDepth) {
            fallbackDepth = depth;
            fallbackPick = component;
            fallbackMesh = surface.part
          }
          continue
        }
        if (depth > nearest) {
          nearest = depth;
          pick = component;
          pickMesh = surface.part
        }
      }
    }
    if (!pick) {
      pick = fallbackPick || shellPick;
      pickMesh = fallbackMesh || shellMesh
    }
    if (pick) {
      const card = meshCards.get(pickMesh) || document.querySelector('[data-card="' + pick + '"]');
      if (isIC611 && card?.dataset.mesh) card.closest('details').open = true;
      card?.click();
    }
  });
  document.getElementById('resetBtn').addEventListener('click', () => {
    yaw = -.69;
    pitch = .20;
    zoom = 1;
    scheduleDraw()
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) dragCanvas.addEventListener(type, e => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchDistance = 0;
    dragging = pointers.size === 1
  });
  dragCanvas.addEventListener('wheel', e => {
    e.preventDefault();
    zoom = Math.max(.72, Math.min(1.55, zoom * (e.deltaY > 0 ? .92 : 1.08)));
    scheduleDraw()
  }, { passive: false });
  partCards.forEach(card => card.addEventListener('click', scheduleDraw));
  document.getElementById('partList').addEventListener('click', scheduleDraw);
  host.classList.add('webgl-ready');

  // Renderizador WebXR imersivo. A imagem da câmera é fornecida pelo dispositivo.
  // A partir daqui ficam o estado e os controles específicos da sessão de AR.
  let xrSession = null, xrStarting = false;
  let immersiveArSupport = null;
  if (navigator.xr?.isSessionSupported) navigator.xr.isSessionSupported('immersive-ar').then(value => {
    immersiveArSupport = value
  }).catch(() => {
    immersiveArSupport = false
  });
  const xrMenu = document.getElementById('xrMenu'), xrExplode = document.getElementById('xrExplode'), xrPlace = document.getElementById('xrPlace');
  const xrComponent = document.getElementById('xrComponent'), xrZoom = document.getElementById('xrZoom');
  const xrTouch = document.getElementById('xrTouch'), xrRotation = document.getElementById('xrRotation'), xrHeight = document.getElementById('xrHeight');
  const xrViews = document.querySelectorAll('[data-xr-view]');
  const xrPartCards = [...partCards];
  // A mesma ordem de peças alimenta o menu do celular e o painel do headset.
  const xrPartLabels = xrPartCards.map((card, index) => {
    const label = card.querySelector('strong')?.textContent || card.firstChild.textContent;
    xrComponent.add(new Option(label.trim(), String(index)));
    return label.trim();
  });
  const xrHint = document.getElementById('xrHint'), xrPartInfo = document.getElementById('xrPartInfo');
  const xrPartName = document.getElementById('xrPartName'), xrPartDescription = document.getElementById('xrPartDescription');
  for (const id of ['xrExit', 'xrExplode', 'xrPlace', 'xrMenu']) {
    document.getElementById(id).addEventListener('beforexrselect', event => event.preventDefault());
  }
  function syncXrView() {
    const view = document.querySelector('.view-btn[data-view].active').dataset.view;
    xrViews.forEach(button => setPressed(button, button.dataset.xrView === view));
    xrExplode.textContent = view === 'exploded' ? 'Montar motor' : 'Explodir motor';
  }
  function selectXrView(view) {
    document.querySelector(`.view-btn[data-view="${view}"]`).click();
    syncXrView();
  }
  xrViews.forEach(button => button.addEventListener('click', () => selectXrView(button.dataset.xrView)));
  xrExplode.addEventListener('click', () => selectXrView(stage.classList.contains('exploded') ? 'assembled' : 'exploded'));

  // As matrizes WebXR são armazenadas por colunas.
  function multiply4(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++)
      for (let r = 0; r < 4; r++)
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o
  }
  function translate4(x, y, z) {
    return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1])
  }
  function rotateY4(a) {
    const c = Math.cos(a), s = Math.sin(a);
    return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1])
  }
  function scale4(s) {
    return new Float32Array([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1])
  }
  // Shaders, interseções e buffers usados para desenhar o modelo em AR.
  const xrVertex = `
    attribute vec3 p, n;
    uniform mat4 mvp, modelView;
    uniform float depthBias;
    varying vec3 normal, position;
    void main(){
      gl_Position=mvp*vec4(p,1.0);
      gl_Position.z-=depthBias*gl_Position.w;
      normal=mat3(modelView)*n;
      position=(modelView*vec4(p,1.0)).xyz;
    }
  `;
  const xrFragment = `
    precision mediump float;
    uniform vec3 color, key;
    uniform float selected, metallic, roughness, opacity;
    varying vec3 normal, position;
    void main(){
      vec3 n=normalize(normal), view=normalize(-position);
      float diffuse=max(dot(n,key),0.0);
      float rim=pow(1.0-max(dot(n,view),0.0),3.0);
      float gloss=pow(max(dot(n,normalize(key+view)),0.0),mix(56.0,10.0,roughness));
      vec3 albedo=mix(color,vec3(.24,.73,.97),selected*.5);
      vec3 lit=albedo*(.55+.6*diffuse)+mix(vec3(.18),color,metallic)*gloss+.09*rim;
      gl_FragColor=vec4(lit,opacity);
    }
  `;
  const xrShadowVertex = `
    attribute vec3 p;
    uniform mat4 mvp;
    varying vec2 uv;
    void main(){uv=p.xz;gl_Position=mvp*vec4(p,1.0);}
  `;
  const xrShadowFragment = `
    precision mediump float;
    varying vec2 uv;
    uniform float strength;
    void main(){
      float radius=length(uv);
      float opacity=(1.0-smoothstep(.22,1.0,radius))*strength;
      gl_FragColor=vec4(0.0,0.0,0.0,opacity);
    }
  `;
  function xrPartVisible(part, selected, inspection) {
    return explosion > 0 || inspection || !hiddenCoreParts.has(part) || selected === part;
  }
  function xrRayHit(vertices, indices, origin, direction, limit) {
    let closest = limit;
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 6, b = indices[i + 1] * 6, c = indices[i + 2] * 6;
      const abx = vertices[b] - vertices[a], aby = vertices[b + 1] - vertices[a + 1], abz = vertices[b + 2] - vertices[a + 2];
      const acx = vertices[c] - vertices[a], acy = vertices[c + 1] - vertices[a + 1], acz = vertices[c + 2] - vertices[a + 2];
      const px = direction.y * acz - direction.z * acy, py = direction.z * acx - direction.x * acz, pz = direction.x * acy - direction.y * acx;
      const determinant = abx * px + aby * py + abz * pz;
      if (Math.abs(determinant) < 1e-8) continue;
      const tx = origin.x - vertices[a], ty = origin.y - vertices[a + 1], tz = origin.z - vertices[a + 2];
      const u = (tx * px + ty * py + tz * pz) / determinant;
      if (u < 0 || u > 1) continue;
      const qx = ty * abz - tz * aby, qy = tz * abx - tx * abz, qz = tx * aby - ty * abx;
      const v = (direction.x * qx + direction.y * qy + direction.z * qz) / determinant;
      if (v < 0 || u + v > 1) continue;
      const distance = (acx * qx + acy * qy + acz * qz) / determinant;
      if (distance > 0 && distance < closest) closest = distance;
    }
    return closest;
  }

  // Inicia a sessão AR, posiciona o motor e encerra os recursos ao sair.
  async function startXR() {
    if (xrStarting || xrSession) return;
    if (!navigator.xr) {
      notify('WebXR não está disponível neste navegador. Abra o link em um navegador compatível com AR.');
      return
    }
    if (immersiveArSupport === false) {
      notify('Este navegador não está oferecendo realidade aumentada imersiva. Abra o site em um navegador WebXR com suporte a RA.');
      return
    }
    let phase = 'preparar o contexto gráfico';
    let controls;
    xrStarting = true;
    try {
      const xrCanvas = document.createElement('canvas');
      const gl = xrCanvas.getContext('webgl', { alpha: true, antialias: true }) || xrCanvas.getContext('experimental-webgl', { alpha: true, antialias: true });
      if (!gl) throw Error('WebGL indisponível');
      const init = {
        optionalFeatures: ['local-floor', 'hit-test', 'dom-overlay', 'hand-tracking'],
        domOverlay: { root: document.getElementById('xrOverlay') }
      };
      // requestSession precisa ser chamado durante o gesto original do botão.
      // Aguarda a preparação assíncrona do contexto somente após a solicitação.
      phase = 'abrir a sessão immersive-ar';
      const sessionRequest = navigator.xr.requestSession('immersive-ar', init);
      xrSession = await sessionRequest;
      window.motorXRSession = xrSession;
      phase = 'preparar o WebGL para XR';
      if (gl.makeXRCompatible) await gl.makeXRCompatible();
      const buffers = modelBuffers(gl);
      const material = programInfo(xrVertex, xrFragment, ['p', 'n'], ['mvp', 'modelView', 'color', 'key', 'selected', 'metallic', 'roughness', 'opacity'], gl);
      const xrOutline = createOutlineRenderer(gl, xrVertex, ['mvp']);
      const contactShadow = programInfo(xrShadowVertex, xrShadowFragment, ['p'], ['mvp', 'strength'], gl);
      const shadowPlane = upload([-1, 0, -1, 1, 0, -1, -1, 0, 1, 1, 0, 1], gl);
      phase = 'criar a camada de imagem AR';
      const layer = new XRWebGLLayer(xrSession, gl, { alpha: true, antialias: true });
      xrSession.updateRenderState({ baseLayer: layer });
      phase = 'obter a referência espacial';
      const session = xrSession;
      let referenceSpace, hasFloorSpace = true;
      try {
        referenceSpace = await xrSession.requestReferenceSpace('local-floor')
      }
      catch (error) {
        if (error?.name !== 'NotSupportedError') throw error;
        hasFloorSpace = false;
        referenceSpace = await xrSession.requestReferenceSpace('local');
      }
      phase = 'iniciar o hit-test';
      let hitSource = null;
      if (session.requestHitTestSource) {
        const viewerSpace = await session.requestReferenceSpace('viewer');
        try {
          hitSource = await session.requestHitTestSource({ space: viewerSpace })
        }
        catch (error) {
          if (!['NotSupportedError', 'NotAllowedError'].includes(error?.name)) throw error
        }
      }
      phase = 'preparar a interface AR';
      const hasTrackedInput = () => Array.from(session.inputSources || []).some(source => source.targetRayMode === 'tracked-pointer');
      let screenGestures = session.domOverlayState?.type === 'screen' && !hasTrackedInput();
      let spatialUi = screenGestures ? null : createSpatialXrUi(gl, programInfo, multiply4);
      let placed = null, homePlacement = null, inverseModel = null, renderedParts = [], selected = null, selectedMesh = null;
      let floorScan = null, floorY = hasFloorSpace ? 0 : null, estimatedFloorY = null, scanStart = null, screenView = null, viewerMatrix = null;
      let offsetX = 0, offsetZ = 0, spatialYaw = 0, spatialZoom = 1, spatialHeight = 0, previousFrameTime = null;
      let positioning = true, partsPage = false, page = 0, aimingAtPanel = false;
      const gesturePointers = new Map();
      const dragThreshold = 6;
      let dragged = false, pinch = null, rotationDrag = null;
      function clearGesture() {
        for (const id of gesturePointers.keys()) {
          if (xrTouch.hasPointerCapture(id)) xrTouch.releasePointerCapture(id);
        }
        gesturePointers.clear();
        dragged = false;
        pinch = null;
        rotationDrag = null;
      }
      function resetTransform() {
        clearGesture();
        offsetX = offsetZ = 0;
        spatialYaw = spatialHeight = 0;
        spatialZoom = 1;
        xrZoom.value = '1';
        xrRotation.value = xrHeight.value = '0';
      }
      resetTransform();
      xrMenu.open = false;
      syncXrView();
      const placementHint = 'Aponte a câmera para uma área plana do piso.';
      const scanningHint = 'Piso detectado. Posicionando o motor…';
      const selectionHint = screenGestures
        ? 'Arraste no motor para girar ou fora dele para mover. Use pinça para zoom.'
        : 'Aponte para uma peça para selecioná-la.';
      xrHint.textContent = placementHint;
      function updateXrDetails() {
        const detail = placed && getPartDetails(selected, selectedMesh);
        if (detail) {
          xrPartName.textContent = xrComponent.selectedOptions[0].text;
          xrPartDescription.textContent = detail.text;
        }
        xrPartInfo.hidden = !detail;
        xrHint.hidden = Boolean(detail);
      }
      function setXrSelection(component = null, mesh = null) {
        selected = component;
        selectedMesh = mesh;
        const activeCard = document.querySelector('.part-card.active');
        if (component) {
          if (activeCard?.dataset.card !== component || (window.selectedMeshId || null) !== mesh) selectPart(component, mesh);
        } else if (activeCard) clearPartSelection();
        const index = xrPartCards.findIndex(card => card.dataset.card === component && (card.dataset.mesh || null) === mesh);
        xrComponent.value = index < 0 ? '' : String(index);
        updateXrDetails();
      }
      function selectXrCard(card) {
        setXrSelection(card?.dataset.card || null, card?.dataset.mesh || null);
      }
      function resetXrScene() {
        resetTransform();
        placed = homePlacement;
        positioning = !placed;
        setXrSelection();
        selectXrView('assembled');
        xrMenu.open = false;
      }
      function placeMotor(x, y, z) {
        placed = translate4(x, y, z);
        homePlacement ??= placed;
        offsetX = offsetZ = 0;
        positioning = false;
        hitSource?.cancel();
        hitSource = null;
        xrPlace.hidden = true;
        xrExplode.hidden = false;
        xrHint.textContent = selectionHint;
        updateXrDetails();
      }
      function viewerHeading() {
        return Math.atan2(-viewerMatrix[2], viewerMatrix[0]);
      }
      function floorLevel() {
        return floorY ?? estimatedFloorY;
      }
      function placeAhead() {
        if (!viewerMatrix) return;
        const heading = viewerHeading();
        placeMotor(viewerMatrix[12] - 1.8 * Math.sin(heading), floorLevel(), viewerMatrix[14] - 1.8 * Math.cos(heading));
      }
      function hitFloor(ray) {
        if (!viewerMatrix || ray.direction.y >= -.02) return null;
        const y = floorLevel(), distance = (y - ray.origin.y) / ray.direction.y;
        if (distance < .35 || distance > 8) return null;
        return {
          distance,
          point: [ray.origin.x + ray.direction.x * distance, y, ray.origin.z + ray.direction.z * distance]
        };
      }
      function setSpatialYaw(value) {
        spatialYaw = ((value + 180) % 360 + 360) % 360 - 180;
      }
      function setSpatialZoom(value) {
        spatialZoom = Math.max(Number(xrZoom.min), Math.min(Number(xrZoom.max), value));
      }
      function actOnPanel(action) {
        if (action?.startsWith('part-')) {
          selectXrCard(xrPartCards[Number(action.slice(5))]);
          return;
        }
        switch (action) {
          case 'assembled':
          case 'exploded':
          case 'internal': selectXrView(action); break;
          case 'controls': partsPage = false; break;
          case 'parts': partsPage = true; break;
          case 'previous-page': page = Math.max(0, page - 1); break;
          case 'next-page': page = Math.min(Math.ceil(xrPartCards.length / spatialUi.pageSize) - 1, page + 1); break;
          case 'place': positioning = true; break;
          case 'cancel-place': positioning = false; break;
          case 'place-ahead': placeAhead(); break;
          case 'clear': setXrSelection(); break;
          case 'rotate-left': setSpatialYaw(spatialYaw - 15); break;
          case 'rotate-right': setSpatialYaw(spatialYaw + 15); break;
          case 'zoom-out': setSpatialZoom(spatialZoom - .1); break;
          case 'zoom-in': setSpatialZoom(spatialZoom + .1); break;
          case 'lower': spatialHeight = Math.max(0, spatialHeight - .1); break;
          case 'raise': spatialHeight = Math.min(2, spatialHeight + .1); break;
          case 'reset': resetXrScene(); break;
          case 'exit': session.end(); break;
        }
      }
      function rayFromPose(pose) {
        const m = pose.transform.matrix;
        return { origin: new DOMPoint(m[12], m[13], m[14]), direction: new DOMPoint(-m[8], -m[9], -m[10], 0) };
      }
      function stickAxis(value = 0) {
        const magnitude = Math.abs(value);
        return magnitude > .18 ? Math.sign(value) * (magnitude - .18) / .82 : 0;
      }
      function updateSpatialTransform(inputSources, dt) {
        if (positioning || !placed) return;
        const heading = viewerHeading(), c = Math.cos(heading), s = Math.sin(heading);
        for (const input of inputSources) {
          if (input.gamepad?.mapping !== 'xr-standard') continue;
          const x = stickAxis(input.gamepad.axes[2]), y = stickAxis(input.gamepad.axes[3]);
          if (input.handedness === 'left') {
            offsetX += (c * x + s * y) * .85 * dt;
            offsetZ += (-s * x + c * y) * .85 * dt;
          } else {
            if (x) setSpatialYaw(spatialYaw + x * 100 * dt);
            if (y) setSpatialZoom(spatialZoom - y * .65 * dt);
          }
        }
      }
      const activeCard = document.querySelector('.part-card.active');
      setXrSelection(activeCard?.dataset.card || null, window.selectedMeshId || null);
      controls = new AbortController();
      const listenerOptions = { signal: controls.signal };
      xrComponent.addEventListener('change', () => {
        const card = xrComponent.value === '' ? null : xrPartCards[Number(xrComponent.value)];
        selectXrCard(card);
        xrMenu.open = false;
      }, listenerOptions);
      document.getElementById('xrReset').addEventListener('click', resetXrScene, listenerOptions);
      xrPlace.hidden = true;
      xrExplode.hidden = false;
      xrPlace.addEventListener('click', placeAhead, listenerOptions);
      function hitTestXr(worldOrigin, worldDirection, anyHit = false) {
        if (!inverseModel) return null;
        const origin = inverseModel.transformPoint(worldOrigin);
        const direction = inverseModel.transformPoint(worldDirection);
        let distance = Infinity, picked = null, fallbackDistance = Infinity, fallbackPick = null, shellDistance = Infinity, shellPick = null;
        const xraySelection = isInternalSelection(selected, selectedMesh);
        const inspection = !hasExplodedSelection(selected) && (cutaway > 0 || xraySelection);
        const prioritizeOtherParts = inspection && xraySelection && !respectsInternalDepth(selected, selectedMesh);
        for (const { item, off } of renderedParts) {
          const localOrigin = { x: origin.x - off[0], y: origin.y - off[1], z: origin.z - off[2] };
          const hit = xrRayHit(item.vertices, item.indices, localOrigin, direction, Infinity);
          if (!Number.isFinite(hit)) continue;
          if (anyHit) return item.part;
          if (inspection && isInspectionCover(item.part, selected)) {
            if (hit < shellDistance) {
              shellDistance = hit;
              shellPick = item.part
            }
            continue
          }
          if (prioritizeOtherParts && meshIsSelected(item.part, selected, selectedMesh)) {
            if (hit < fallbackDistance) {
              fallbackDistance = hit;
              fallbackPick = item.part
            }
            continue
          }
          if (hit < distance) {
            distance = hit;
            picked = item.part
          }
        }
        return picked || fallbackPick || shellPick;
      }
      function pickFromRay(worldOrigin, worldDirection) {
        if (!inverseModel) return;
        const picked = hitTestXr(worldOrigin, worldDirection);
        const component = componentForMesh[picked];
        const mesh = meshCards.has(picked) ? picked : null;
        if (component === selected && mesh === selectedMesh) setXrSelection();
        else setXrSelection(component || null, mesh);
      }
      session.addEventListener('select', event => {
        if (!viewerMatrix) return;
        if (screenGestures && event.inputSource.targetRayMode === 'screen') return;
        const pose = event.frame.getPose(event.inputSource.targetRaySpace, referenceSpace);
        if (!pose) return;
        const ray = rayFromPose(pose);
        const panelHit = spatialUi?.hit(ray);
        if (panelHit) {
          actOnPanel(panelHit.action);
          return
        }
        if (!screenGestures && positioning) {
          const floorHit = hitFloor(ray);
          if (floorHit) placeMotor(...floorHit.point);
          return;
        }
        pickFromRay(ray.origin, ray.direction);
      }, listenerOptions);
      function screenRay(point, bounds) {
        const ndcX = 2 * (point.x - bounds.left) / bounds.width - 1;
        const ndcY = 1 - 2 * (point.y - bounds.top) / bounds.height;
        const near = screenView.inverseProjection.transformPoint(new DOMPoint(ndcX, ndcY, -1));
        const world = screenView.camera.transformPoint(new DOMPoint(near.x, near.y, near.z, 0));
        const length = Math.hypot(world.x, world.y, world.z);
        return new DOMPoint(world.x / length, world.y / length, world.z / length, 0);
      }
      function startSingleFingerDrag(point) {
        const bounds = xrTouch.getBoundingClientRect();
        const touchesMotor = hitTestXr(screenView.origin, screenRay(point, bounds), true);
        rotationDrag = touchesMotor ? { x: point.x, degrees: xrRotation.valueAsNumber, width: bounds.width } : null;
      }
      function dragMotor(from, to) {
        const bounds = xrTouch.getBoundingClientRect();
        const { camera, origin, projection } = screenView;
        const distance = Math.max(.35, Math.hypot(placed[12] + offsetX - origin.x, placed[14] + offsetZ - origin.z));
        const height = placed[13] + xrHeight.valueAsNumber;
        const before = screenRay(from, bounds), after = screenRay(to, bounds);
        const beforeDepth = (height - origin.y) / before.y, afterDepth = (height - origin.y) / after.y;
        const maxDepth = Math.max(5, distance * 2.5);
        if (beforeDepth > 0 && beforeDepth < maxDepth && afterDepth > 0 && afterDepth < maxDepth) {
          offsetX += after.x * afterDepth - before.x * beforeDepth;
          offsetZ += after.z * afterDepth - before.z * beforeDepth;
          return;
        }
        // Perto do horizonte, usa a escala da imagem para evitar saltos no piso.
        const rightLength = Math.hypot(camera.m11, camera.m13);
        if (rightLength < .001) return;
        const rightX = camera.m11 / rightLength, rightZ = camera.m13 / rightLength;
        const right = 2 * distance * (to.x - from.x) / (projection[0] * bounds.width);
        const away = 2 * distance * (from.y - to.y) / (projection[5] * bounds.height);
        offsetX += rightX * right + rightZ * away;
        offsetZ += rightZ * right - rightX * away;
      }
      const pointFromEvent = event => ({ x: event.clientX, y: event.clientY });
      function pinchDistance() {
        const [first, second] = gesturePointers.values();
        return Math.hypot(first.x - second.x, first.y - second.y);
      }
      if (screenGestures) {
        // O DOM interpreta o gesto completo antes de decidir se houve um toque.
        xrTouch.addEventListener('beforexrselect', event => event.preventDefault(), listenerOptions);
        xrTouch.addEventListener('pointerdown', event => {
          if (event.button !== 0 || !screenGestures || !screenView || gesturePointers.size === 2) return;
          const point = pointFromEvent(event);
          gesturePointers.set(event.pointerId, point);
          xrTouch.setPointerCapture(event.pointerId);
          if (gesturePointers.size === 2) {
            dragged = true;
            pinch = { distance: pinchDistance(), zoom: xrZoom.valueAsNumber };
          } else startSingleFingerDrag(point);
        }, listenerOptions);
        xrTouch.addEventListener('pointermove', event => {
          const previous = gesturePointers.get(event.pointerId);
          if (!previous || !screenView) return;
          const point = pointFromEvent(event);
          if (!dragged && Math.hypot(point.x - previous.x, point.y - previous.y) < dragThreshold) return;
          dragged = true;
          gesturePointers.set(event.pointerId, point);
          if (pinch) {
            const distance = pinchDistance();
            if (pinch.distance >= 1) xrZoom.valueAsNumber = pinch.zoom * distance / pinch.distance;
            else if (distance >= 1) pinch.distance = distance;
          } else if (rotationDrag) {
            const degrees = rotationDrag.degrees + 360 * (point.x - rotationDrag.x) / rotationDrag.width;
            xrRotation.valueAsNumber = ((degrees + 180) % 360 + 360) % 360 - 180;
          } else dragMotor(previous, point);
        }, listenerOptions);
        function endPointer(event) {
          const previous = gesturePointers.get(event.pointerId);
          if (!previous) return;
          const point = pointFromEvent(event);
          const tap = event.type === 'pointerup' && !dragged && Math.hypot(point.x - previous.x, point.y - previous.y) < dragThreshold;
          gesturePointers.delete(event.pointerId);
          pinch = null;
          if (!gesturePointers.size) {
            dragged = false;
            rotationDrag = null;
          } else if (screenView) {
            // Retoma o arraste a partir do dedo que ficou depois da pinça.
            startSingleFingerDrag(gesturePointers.values().next().value);
          }
          if (tap && screenView) {
            const direction = screenRay(point, xrTouch.getBoundingClientRect());
            pickFromRay(screenView.origin, direction);
          }
        }
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
          xrTouch.addEventListener(type, endPointer, listenerOptions);
        }
      }
      document.body.classList.add('xr-active');
      document.body.classList.toggle('xr-spatial', !screenGestures);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.clearColor(0, 0, 0, 0);
      gl.depthFunc(gl.LEQUAL);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const arButton = document.getElementById('arBtn');
      session.addEventListener('end', () => {
        controls.abort();
        xrMenu.open = false;
        clearGesture();
        spatialUi?.dispose();
        document.body.classList.remove('xr-active', 'xr-spatial');
        arButton.textContent = 'Ver no meu espaço';
        xrSession = null;
        window.motorXRSession = null;
        scheduleDraw();
      }, { once: true });
      arButton.textContent = 'Sair da realidade aumentada';
      session.requestAnimationFrame(function frame(time, xrFrame) {
        if (xrSession !== session) return;
        session.requestAnimationFrame(frame);
        const pose = xrFrame.getViewerPose(referenceSpace);
        if (!pose) {
          inverseModel = null;
          screenView = null;
          floorScan = null;
          viewerMatrix = null;
          previousFrameTime = null;
          clearGesture();
          return;
        }
        viewerMatrix = pose.transform.matrix;
        estimatedFloorY ??= viewerMatrix[13] - 1.35;
        const inputs = Array.from(session.inputSources || []);
        if (screenGestures && hasTrackedInput()) {
          clearGesture();
          screenView = null;
          spatialYaw = xrRotation.valueAsNumber;
          spatialZoom = xrZoom.valueAsNumber;
          spatialHeight = xrHeight.valueAsNumber;
          screenGestures = false;
          spatialUi = createSpatialXrUi(gl, programInfo, multiply4);
          document.body.classList.add('xr-spatial');
        }
        const dt = previousFrameTime === null ? 0 : Math.min(.05, Math.max(0, (time - previousFrameTime) / 1000));
        previousFrameTime = time;
        advanceView(performance.now());
        const explodedSelection = hasExplodedSelection(selected);
        const xraySelection = isInternalSelection(selected, selectedMesh);
        const inspection = !explodedSelection && (cutaway > 0 || xraySelection);
        const highlightOnly = !explodedSelection && (isIC611 || (selectedMotor === 'w50' && ventilationShellParts.has(selectedMesh)));
        if (!placed && hitSource) {
          let point = null;
          for (const hit of xrFrame.getHitTestResults(hitSource)) {
            const hitPose = hit.getPose(referenceSpace);
            const matrix = hitPose?.transform.matrix;
            if (matrix && matrix[5] >= .96) {
              point = [matrix[12], matrix[13], matrix[14]];
              break
            }
          }
          if (floorScan && time - floorScan.last > 250) floorScan = null;
          if (point) {
            const [hitX, hitY, hitZ] = point;
            // A leitura se desloca pelo mesmo piso que o observador. Por isso,
            // a confirmação compara somente a altura da superfície.
            if (!floorScan || Math.abs(hitY - floorScan.height) > .045) {
              floorScan = { height: hitY, start: time, last: time, count: 1 };
            } else {
              floorScan.last = time;
              floorScan.count++;
              floorScan.height += (hitY - floorScan.height) / floorScan.count;
              if (floorScan.count >= 3 && time - floorScan.start >= 90) {
                if (!hasFloorSpace) floorY = floorScan.height;
                if (screenGestures) placeMotor(hitX, floorScan.height, hitZ);
                else {
                  hitSource.cancel();
                  hitSource = null;
                }
              }
            }
          }
          const hint = placed ? selectionHint : floorScan ? scanningHint : placementHint;
          if (xrHint.textContent !== hint) xrHint.textContent = hint;
        }
        if (screenGestures && !placed) {
          scanStart ??= time;
          const canPlaceAhead = !hitSource || time - scanStart >= 2600;
          xrPlace.hidden = !canPlaceAhead;
          xrExplode.hidden = canPlaceAhead;
          if (!hitSource) xrHint.textContent = 'Use Colocar à frente para posicionar o motor.';
        }
        let rays = [], hover = null;
        if (spatialUi) {
          updateSpatialTransform(inputs, dt);
          spatialUi.updateAnchor(viewerMatrix, aimingAtPanel);
          const detail = getPartDetails(selected, selectedMesh);
          spatialUi.setContent({
            title: 'WEG ' + motorTitle,
            view: stage.classList.contains('exploded') ? 'exploded' : stage.classList.contains('internal') ? 'internal' : 'assembled',
            placing: positioning, placed: Boolean(placed), floorEstimated: floorY === null,
            partsPage, page, labels: xrPartLabels,
            selectedIndex: xrComponent.selectedIndex - 1,
            partName: detail ? xrComponent.selectedOptions[0].text : '',
            partText: detail?.text || ''
          });
          aimingAtPanel = false;
          for (const input of inputs) {
            const inputPose = xrFrame.getPose(input.targetRaySpace, referenceSpace);
            if (!inputPose) continue;
            const ray = rayFromPose(inputPose);
            const panelHit = spatialUi.hit(ray);
            const floorHit = !panelHit && positioning ? hitFloor(ray) : null;
            if (panelHit) {
              aimingAtPanel = true;
              hover ??= panelHit.action;
            }
            rays.push({ ...ray, distance: panelHit?.distance ?? floorHit?.distance ?? 3.5, floorPoint: floorHit?.point });
          }
        }
        let model = null, groundModel = null;
        const height = screenGestures ? xrHeight.valueAsNumber : spatialHeight;
        if (placed) {
          const yaw = (screenGestures ? xrRotation.valueAsNumber : spatialYaw) * Math.PI / 180;
          const zoom = screenGestures ? xrZoom.valueAsNumber : spatialZoom;
          const anchored = multiply4(translate4(offsetX, 0, offsetZ), placed);
          groundModel = multiply4(anchored, multiply4(rotateY4(yaw), multiply4(scale4(.25 * zoom), translate4(0, -floor, 0))));
          model = multiply4(translate4(0, height, 0), groundModel);
        }
        if (model) {
          inverseModel = DOMMatrix.fromFloat32Array(model).inverse();
          renderedParts = buffers.filter(item => explodedSelection || xrPartVisible(item.part, selected, inspection))
            .map(item => ({ item, off: partOffset(item.part) }));
          if (screenGestures && pose.views.length) {
            const view = pose.views[0], projection = view.projectionMatrix;
            const camera = DOMMatrix.fromFloat32Array(view.transform.inverse.matrix).invertSelf();
            screenView = {
camera, projection, origin: camera.transformPoint(new DOMPoint()),
              inverseProjection: DOMMatrix.fromFloat32Array(projection).invertSelf()
};
          }
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
        for (const view of pose.views) {
          const vp = layer.getViewport(view);
          gl.viewport(vp.x, vp.y, vp.width, vp.height);
          gl.scissor(vp.x, vp.y, vp.width, vp.height);
          gl.enable(gl.SCISSOR_TEST);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          const viewMatrix = view.transform.inverse.matrix;
          const projection = view.projectionMatrix;
          const viewProjection = spatialUi ? multiply4(projection, viewMatrix) : null;
          if (!model) {
            spatialUi?.draw(viewProjection, rays, hover);
            continue;
          }
          const modelView = multiply4(viewMatrix, model);

          const shadowTransform = translate4(.18, floor + .003, -.12);
          shadowTransform[0] = 2.8 + 4.1 * explosion;
          shadowTransform[10] = 1.65;
          gl.useProgram(contactShadow.program);
          gl.bindBuffer(gl.ARRAY_BUFFER, shadowPlane);
          gl.enableVertexAttribArray(contactShadow.a.p);
          gl.vertexAttribPointer(contactShadow.a.p, 3, gl.FLOAT, false, 0, 0);
          const shadowView = multiply4(viewMatrix, groundModel);
          gl.uniformMatrix4fv(contactShadow.u.mvp, false, multiply4(projection, multiply4(shadowView, shadowTransform)));
          gl.uniform1f(contactShadow.u.strength, .28 / (1 + height * 3));
          gl.depthMask(false);
          gl.enable(gl.BLEND);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          gl.disable(gl.BLEND);
          gl.depthMask(true);

          const { a, u } = material;
          gl.useProgram(material.program);
          const light = new DOMPoint(-.42, 1, .32, 0).matrixTransform(DOMMatrix.fromFloat32Array(viewMatrix));
          const length = Math.hypot(light.x, light.y, light.z);
          gl.uniform3f(u.key, light.x / length, light.y / length, light.z / length);
          const parts = renderedParts.map(({ item, off }) => ({
            item, partView: multiply4(modelView, translate4(...off)),
            active: meshIsSelected(item.part, selected, selectedMesh),
            cover: inspection && isInspectionCover(item.part, selected)
          }));
          const activeParts = selected ? parts.filter(part => part.active) : [];
          const showSelectionThroughShell = xraySelection && explosion === 0 && !respectsInternalDepth(selected, selectedMesh);
          function drawPart({ item, partView, active }) {
            gl.bindBuffer(gl.ARRAY_BUFFER, item.buffer);
            gl.enableVertexAttribArray(a.p);
            gl.vertexAttribPointer(a.p, 3, gl.FLOAT, false, 24, 0);
            gl.enableVertexAttribArray(a.n);
            gl.vertexAttribPointer(a.n, 3, gl.FLOAT, false, 24, 12);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, item.indexBuffer);
            gl.uniformMatrix4fv(u.modelView, false, partView);
            gl.uniformMatrix4fv(u.mvp, false, multiply4(projection, partView));
            gl.uniform3fv(u.color, item.rgb);
            gl.uniform1f(u.metallic, item.metal);
            gl.uniform1f(u.roughness, item.rough);
            gl.uniform1f(u.selected, active ? 1 : 0);
            gl.drawElements(gl.TRIANGLES, item.count, gl.UNSIGNED_SHORT, 0);
          }
          gl.uniform1f(u.opacity, 1);
          if (inspection) {
            for (const part of parts) if (!part.cover) drawPart(part);
            gl.depthMask(false);
            gl.enable(gl.BLEND);
            gl.uniform1f(u.opacity, .13);
            for (const part of parts) if (part.cover) drawPart(part);
            gl.depthMask(true);
            gl.disable(gl.BLEND);
            if (showSelectionThroughShell) {
              if (selected === 'shaft') {
                drawShaftOverlay(gl, u.opacity, () => activeParts.forEach(drawPart));
              } else {
                gl.disable(gl.DEPTH_TEST);
                gl.uniform1f(u.opacity, .83);
                gl.uniform1f(u.selected, 1);
                for (const part of activeParts) if (!groupedParts || !part.cover) drawPart(part);
                gl.enable(gl.DEPTH_TEST);
              }
            }
          } else for (const part of parts) {
            if (!selected || highlightOnly || part.active) drawPart(part);
          }
          if (selected && !inspection && !highlightOnly) {
            const ghosts = parts.filter(part => !part.active);
            // Desenha primeiro a superfície fantasma mais próxima para evitar
            // sobreposição excessiva de faces translúcidas.
            gl.colorMask(false, false, false, false);
            for (const part of ghosts) drawPart(part);
            gl.colorMask(true, true, true, true);
            gl.depthMask(false);
            gl.enable(gl.BLEND);
            gl.uniform1f(u.opacity, otherPartsOpacity);
            for (const part of ghosts) drawPart(part);
            gl.disable(gl.BLEND);
            gl.depthMask(true);
          }
          if (activeParts.length) {
            xrOutline(layer.framebuffer, vp, selectionOutlineWidth, mask => {
              for (const { item, partView, active, cover } of inspection && !showSelectionThroughShell ? parts : activeParts) {
                if (cover && !active) continue;
                gl.uniform2f(mask.u.maskValue, active ? 1 : 0, 0);
                gl.bindBuffer(gl.ARRAY_BUFFER, item.buffer);
                gl.enableVertexAttribArray(mask.a.p);
                gl.vertexAttribPointer(mask.a.p, 3, gl.FLOAT, false, 24, 0);
                gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, item.indexBuffer);
                gl.uniformMatrix4fv(mask.u.mvp, false, multiply4(projection, partView));
                gl.drawElements(gl.TRIANGLES, item.count, gl.UNSIGNED_SHORT, 0);
              }
            }, (mask, drawEdges) => {
              const drawn = new Set();
              for (const { item, partView } of activeParts) {
                if (drawn.has(item.part)) continue;
                drawn.add(item.part);
                gl.uniformMatrix4fv(mask.u.mvp, false, multiply4(projection, partView));
                drawEdges(item.part);
              }
            });
          }
          spatialUi?.draw(viewProjection, rays, hover);
        }
      });
    } catch (error) {
      console.error(`Falha ao ${phase}:`, error);
      document.body.classList.remove('xr-active', 'xr-spatial');
      if (xrSession) { try { await xrSession.end() } catch { } }
      xrSession = null;
      window.motorXRSession = null;
      const name = error?.name || 'Erro';
      let message;
      if (name === 'NotAllowedError') message = 'A sessão foi bloqueada. Confira as permissões de realidade aumentada no navegador.';
      else if (name === 'NotSupportedError' && phase === 'abrir a sessão immersive-ar') message = 'O navegador não conseguiu abrir uma sessão de RA imersiva.';
      else if (name === 'SecurityError') message = 'Abra o protótipo pelo link HTTPS e inicie a sessão pelo botão.';
      else message = `Falha ao ${phase} (${name}): ${error?.message || 'tente novamente em um navegador compatível com RA.'}`;
      notify(message);
    }
    finally {
      if (!xrSession) controls?.abort();
      xrStarting = false;
    }
  }
  window.startMotorXR = startXR;
})();
