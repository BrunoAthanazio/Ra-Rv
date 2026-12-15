// Painel e ponteiros desenhados na cena WebXR, independentes da sobreposição HTML.
function createSpatialXrUi(gl, programInfo, multiply4) {
  const size = 768, width = .73, height = .73;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  const panel = programInfo(`
    attribute vec2 p, uv;
    uniform mat4 mvp;
    varying vec2 texcoord;
    void main(){texcoord=uv;gl_Position=mvp*vec4(p,0.,1.);}
  `, `
    precision mediump float;
    uniform sampler2D atlas;
    varying vec2 texcoord;
    void main(){gl_FragColor=texture2D(atlas,texcoord);}
  `, ['p', 'uv'], ['mvp', 'atlas'], gl);
  const beam = programInfo(`
    attribute vec3 p;
    uniform mat4 viewProjection;
    void main(){gl_Position=viewProjection*vec4(p,1.);}
  `, `
    precision mediump float;
    void main(){gl_FragColor=vec4(.28,.86,1.,1.);}
  `, ['p'], ['viewProjection'], gl);
  const quad = gl.createBuffer(), lineBuffer = gl.createBuffer(), texture = gl.createTexture();
  const x = width / 2, y = height / 2;
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-x, -y, 0, 1, x, -y, 1, 1, -x, y, 0, 0, x, y, 1, 0]), gl.STATIC_DRAW);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  let anchorPose = null, transform = null, inverse = null, state = null, buttons = [], contentKey = '', textureKey = '';
  const pageSize = 5;

  // Mantém o painel parado enquanto o usuário aponta para ele.
  function updateAnchor(viewer, aimingAtPanel) {
    if (anchorPose && aimingAtPanel) return;
    if (anchorPose) {
      const displacement = Math.hypot(viewer[12] - anchorPose[12], viewer[13] - anchorPose[13], viewer[14] - anchorPose[14]);
      const alignment = viewer[8] * anchorPose[8] + viewer[9] * anchorPose[9] + viewer[10] * anchorPose[10];
      if (displacement < .5 && alignment > Math.cos(Math.PI / 10)) return;
    }
    anchorPose = new Float32Array(viewer);
    const matrix = DOMMatrix.fromFloat32Array(viewer).translate(.48, -.13, -1.3);
    transform = matrix.toFloat32Array();
    inverse = matrix.inverse();
  }

  // O desenho e a seleção por raio usam os mesmos retângulos dos botões.
  function setContent(next) {
    const key = JSON.stringify(next);
    if (key === contentKey) return;
    contentKey = key;
    state = next;
    buttons = [];
    function row(top, items) {
      const spacing = 12, left = 24, buttonWidth = (size - left * 2 - spacing * (items.length - 1)) / items.length;
      items.forEach(([label, action, active], index) => {
        buttons.push({ label, action, active, x: left + (buttonWidth + spacing) * index, y: top, w: buttonWidth, h: 54 });
      });
    }
    if (next.placing) {
      row(334, [['Colocar à frente', 'place-ahead']]);
      row(410, next.placed ? [['Cancelar', 'cancel-place'], ['Sair da RA', 'exit']] : [['Sair da RA', 'exit']]);
      return;
    }
    row(74, [['Controles', 'controls', !next.partsPage], ['Peças', 'parts', next.partsPage]]);
    if (next.partsPage) {
      next.labels.slice(next.page * pageSize, (next.page + 1) * pageSize).forEach((label, index) => {
        const partIndex = next.page * pageSize + index;
        row(144 + index * 68, [[label, 'part-' + partIndex, partIndex === next.selectedIndex]]);
      });
      row(491, [
        [next.page > 0 ? 'Anterior' : '', 'previous-page'],
        [next.page + 1 < Math.ceil(next.labels.length / pageSize) ? 'Próxima' : '', 'next-page']
      ].map(([label, action]) => [label, label ? action : null]));
      return;
    }
    row(144, [
      ['Montado', 'assembled', next.view === 'assembled'],
      ['Explodido', 'exploded', next.view === 'exploded'],
      ['Interno', 'internal', next.view === 'internal']
    ]);
    row(212, [['Mover pelo piso', 'place'], ['Limpar seleção', 'clear']]);
    row(280, [['Girar à esquerda', 'rotate-left'], ['Girar à direita', 'rotate-right']]);
    row(348, [['Zoom −', 'zoom-out'], ['Zoom +', 'zoom-in']]);
    row(416, [['Baixar', 'lower'], ['Elevar', 'raise']]);
    row(484, [['Reiniciar', 'reset'], ['Sair da RA', 'exit']]);
  }

  // Converte o raio do controle em coordenadas de pixel no painel.
  function hit(ray) {
    if (!inverse) return null;
    const origin = inverse.transformPoint(ray.origin), direction = inverse.transformPoint(ray.direction);
    if (direction.z >= -.001) return null;
    const distance = -origin.z / direction.z;
    if (distance <= 0) return null;
    const px = (.5 + (origin.x + distance * direction.x) / width) * size;
    const py = (.5 - (origin.y + distance * direction.y) / height) * size;
    if (px < 0 || px > size || py < 0 || py > size) return null;
    const button = buttons.find(item => px >= item.x && px <= item.x + item.w && py >= item.y && py <= item.y + item.h);
    return { distance, action: button?.action || null };
  }

  // Atualiza a textura apenas quando muda o conteúdo ou o botão sob o ponteiro.
  function paint(hover) {
    const key = contentKey + '|' + hover;
    if (key === textureKey) return;
    textureKey = key;
    const ctx = context;
    ctx.fillStyle = '#102d45';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#70b9e7';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, size - 4, size - 4);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 32px system-ui';
    ctx.fillStyle = '#f2faff';
    ctx.fillText(state.title, 24, 39, size - 48);
    if (state.placing) {
      ctx.font = 'bold 34px system-ui';
      ctx.fillText(state.placed ? 'Mover motor' : 'Posicionar motor', 28, 140, size - 56);
      ctx.font = '27px system-ui';
      ctx.fillText('Aponte para o piso e confirme a seleção.', 28, 207, size - 56);
      ctx.fillStyle = '#b9d8ee';
      ctx.fillText(state.floorEstimated ? 'Altura do piso estimada pelo visualizador.' : 'O motor fica ancorado no ponto escolhido.', 28, 261, size - 56);
    }
    for (const button of buttons) {
      if (!button.action) continue;
      const focused = button.action === hover;
      ctx.fillStyle = focused ? '#c5edff' : button.active ? '#0875b6' : '#235275';
      ctx.fillRect(button.x, button.y, button.w, button.h);
      ctx.fillStyle = focused ? '#102d45' : '#f5fbff';
      ctx.font = 'bold 25px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText(button.label, button.x + button.w / 2, button.y + button.h / 2, button.w - 18);
    }
    if (!state.placing) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#c6e5f6';
      ctx.font = '25px system-ui';
      if (state.partName) {
        ctx.font = 'bold 28px system-ui';
        ctx.fillText(state.partName, 26, 579, size - 52);
        ctx.font = '25px system-ui';
        let line = '', rowY = 620;
        for (const word of state.partText.split(/\s+/)) {
          const next = line ? line + ' ' + word : word;
          if (ctx.measureText(next).width > size - 52 && line) {
            ctx.fillText(line, 26, rowY);
            rowY += 32;
            line = word;
          } else line = next;
        }
        ctx.fillText(line, 26, rowY);
      } else {
        ctx.fillText('Aponte para uma peça e confirme a seleção.', 26, 597, size - 52);
        ctx.fillText('Analógico esquerdo move o motor.', 26, 641, size - 52);
        ctx.fillText('Analógico direito gira e ajusta o zoom.', 26, 680, size - 52);
      }
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  }
  function draw(viewProjection, rays, hover) {
    if (!transform) return;
    const lines = [];
    for (const { origin, direction, distance, floorPoint } of rays) {
      lines.push(origin.x, origin.y, origin.z, origin.x + direction.x * distance, origin.y + direction.y * distance, origin.z + direction.z * distance);
      if (floorPoint) {
        const [x, y, z] = floorPoint, r = .075;
        lines.push(x - r, y, z, x + r, y, z, x, y, z - r, x, y, z + r);
      }
    }
    gl.depthMask(false);
    if (lines.length) {
      gl.useProgram(beam.program);
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(beam.a.p);
      gl.vertexAttribPointer(beam.a.p, 3, gl.FLOAT, false, 0, 0);
      gl.uniformMatrix4fv(beam.u.viewProjection, false, viewProjection);
      gl.drawArrays(gl.LINES, 0, lines.length / 3);
    }
    paint(hover);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(panel.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(panel.u.atlas, 0);
    gl.uniformMatrix4fv(panel.u.mvp, false, multiply4(viewProjection, transform));
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(panel.a.p);
    gl.vertexAttribPointer(panel.a.p, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(panel.a.uv);
    gl.vertexAttribPointer(panel.a.uv, 2, gl.FLOAT, false, 16, 8);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
  }
  function dispose() {
    gl.deleteTexture(texture);
    gl.deleteBuffer(quad);
    gl.deleteBuffer(lineBuffer);
    gl.deleteProgram(panel.program);
    gl.deleteProgram(beam.program);
  }
  return { updateAnchor, setContent, hit, draw, dispose, pageSize };
}
