// Carrega um modelo GLB exportado da Unity e prepara seus dados.
// As malhas usam índices e os materiais não dependem de texturas externas.
async function carregarMotorW22(url) {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error('Falha ao carregar o GLB: ' + response.status);
  }

  const bytes = await response.arrayBuffer();
  const header = new DataView(bytes);
  const magic = header.getUint32(0, true);
  const version = header.getUint32(4, true);

  if (magic !== 0x46546c67 || version !== 2) {
    throw new Error('GLB inválido');
  }

  const jsonLength = header.getUint32(12, true);
  const jsonBytes = new Uint8Array(bytes, 20, jsonLength);
  const document = JSON.parse(new TextDecoder().decode(jsonBytes));
  const binaryOffset = 28 + jsonLength;

  // Cria uma visão tipada para ler posições, normais e índices dos buffers.
  function attribute(accessorId) {
    const accessor = document.accessors[accessorId];
    const bufferView = document.bufferViews[accessor.bufferView];
    const ArrayType = accessor.componentType === 5123 ? Uint16Array : Float32Array;
    const componentsPerItem = { VEC3: 3, SCALAR: 1 }[accessor.type];
    const byteOffset = binaryOffset
      + (bufferView.byteOffset || 0)
      + (accessor.byteOffset || 0);

    return new ArrayType(
      bytes,
      byteOffset,
      accessor.count * componentsPerItem
    );
  }

  // Converte os nomes dos grupos do GLB para as chaves usadas na interface.
  const components = {
    Housing: 'housing',
    Shaft: 'shaft',
    Rotor: 'rotor',
    Stator: 'stator',
    TerminalBox: 'terminal',
    FrontBearing: 'bearingL',
    RearBearing: 'bearingR',
    FrontEndShield: 'endcapL',
    RearEndShield: 'endcapR',
    CoolingFan: 'fan',
    FanCover: 'fanGuard',
    EndcapL: 'endcapL',
    EndcapR: 'endcapR',
    Terminal: 'terminal',
    housing: 'housing', 'cooling-fins': 'cooling-fins', 'mounting-base': 'mounting-base', 'temperature-sensors': 'temperature-sensors',
    stator: 'stator', windings: 'windings', 'internal-air': 'internal-air', rotor: 'rotor', shaft: 'shaft',
    'front-bearing': 'front-bearing', 'rear-bearing': 'rear-bearing', 'front-shield': 'front-shield', 'rear-shield': 'rear-shield',
    'air-deflector': 'air-deflector', fan: 'fan', 'fan-cover': 'fan-cover',
    'terminal-box': 'terminal-box', 'terminal-lid': 'terminal-lid', terminals: 'terminals',
    'service-panels': 'service-panels', 'internal-fan': 'internal-fan', 'external-fan': 'external-fan',
    'air-ducts': 'air-ducts', 'heat-exchanger': 'heat-exchanger', 'cooling-tubes': 'cooling-tubes',
    'air-inlet': 'air-inlet', 'air-outlet': 'air-outlet'
  };

  const scale = 0.70;
  const surfaces = [];
  const offsets = {};
  const exteriorParts = new Set();
  let floor = Infinity;
  let ceiling = -Infinity;
  let explodedFloor = Infinity;
  let explodedCeiling = -Infinity;

  // Percorre grupos e primitivas para montar as superfícies do visualizador.
  for (const groupId of document.scenes[document.scene].nodes) {
    const group = document.nodes[groupId];
    const part = components[group.name];

    offsets[part] = group.extras.explosionOffset.map(value => value * scale);
    if (group.extras.exterior) exteriorParts.add(part);

    for (const childId of group.children) {
      const node = document.nodes[childId];
      const mesh = document.meshes[node.mesh];

      for (const primitive of mesh.primitives) {
        const positions = attribute(primitive.attributes.POSITION);
        const normals = attribute(primitive.attributes.NORMAL);
        const material = document.materials[primitive.material].pbrMetallicRoughness;
        const rgb = material.baseColorFactor
          .slice(0, 3)
          .map(value => value <= 0.0031308
            ? 12.92 * value
            : 1.055 * value ** (1 / 2.4) - 0.055);

        // Preserva o ajuste de cor do W50 após a conversão para sRGB.
        if (url.toLowerCase().includes('w50'))
          for (let i = 0; i < rgb.length; i++) rgb[i] *= .88;

        const nodeTranslation = node.translation || [0, 0, 0];
        const groupTranslation = group.translation || [0, 0, 0];
        const translation = nodeTranslation.map((value, index) => value + groupTranslation[index]);
        const vertices = new Float32Array(positions.length * 2);
        let minY = Infinity, maxY = -Infinity;

        // Intercala a posição e a normal de cada vértice no mesmo buffer.
        for (let index = 0; index < positions.length; index += 3) {
          for (let axis = 0; axis < 3; axis++) {
            vertices[2 * index + axis] = (positions[index + axis] + translation[axis]) * scale;
            vertices[2 * index + axis + 3] = normals[index + axis];
          }

          minY = Math.min(minY, vertices[2 * index + 1]);
          maxY = Math.max(maxY, vertices[2 * index + 1]);
        }

        // Os limites das duas vistas definem a base e o centro de enquadramento.
        floor = Math.min(floor, minY);
        ceiling = Math.max(ceiling, maxY);
        explodedFloor = Math.min(explodedFloor, minY + offsets[part][1]);
        explodedCeiling = Math.max(explodedCeiling, maxY + offsets[part][1]);

        surfaces.push({
          name: mesh.name,
          part,
          vertices,
          indices: attribute(primitive.indices),
          rgb,
          metal: material.metallicFactor,
          rough: material.roughnessFactor
        });
      }
    }
  }

  return {
    surfaces, offsets, floor, exteriorParts,
    centerY: (floor + ceiling) / 2,
    explodedCenterY: (explodedFloor + explodedCeiling) / 2
  };
}
