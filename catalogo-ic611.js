// Peças e funções do catálogo do prefab Motor_W60_IC611 do projeto WEG Inside.
const ic611Parts = {
  housing: ['Carcaça modular', 'Suporta os conjuntos eletromecânico e térmico.'],
  'service-panels': ['Painéis de inspeção', 'Fecham as janelas laterais que dão acesso ao interior do motor.'],
  'mounting-base': ['Base modular', 'Sustenta o conjunto e oferece pontos de fixação e alinhamento na fundação.'],
  stator: ['Núcleo laminado', 'Conduz o fluxo magnético produzido pelos enrolamentos.'],
  windings: ['Enrolamentos de cobre', 'Criam o campo magnético girante que induz corrente na gaiola do rotor.'],
  rotor: ['Rotor de gaiola', 'Converte a interação entre correntes induzidas e campo magnético em torque.'],
  shaft: ['Eixo', 'Transmite o torque do rotor à carga acionada.'],
  'front-bearing': ['Rolamento dianteiro', 'Sustenta e mantém o eixo alinhado no lado do acoplamento.'],
  'rear-bearing': ['Rolamento traseiro', 'Sustenta o eixo no lado da ventilação, permitindo a rotação com baixo atrito.'],
  'front-shield': ['Tampa do lado acionado', 'Fecha o motor no lado do acoplamento e posiciona o mancal em relação à carcaça.'],
  'rear-shield': ['Tampa do lado da ventilação', 'Fecha o motor junto ao ventilador externo e posiciona o mancal em relação à carcaça.'],
  'internal-fan': ['Ventilador interno', 'Move o ar dentro do motor fechado entre o estator, o rotor e o trocador.'],
  'external-fan': ['Ventilador externo', 'Aspira ar ambiente e o impulsiona ao longo do feixe tubular.'],
  'air-ducts': ['Dutos de ar interno', 'Canalizam o ar aquecido até o trocador e devolvem o ar resfriado ao interior.'],
  'heat-exchanger': ['Carenagem do trocador', 'Envolve o feixe tubular e conduz o ar interno pelo lado externo dos tubos.'],
  'cooling-tubes': ['Tubos de troca térmica', 'Conduzem o ar ambiente por dentro dos tubos e permitem a troca de calor com o ar interno.'],
  'air-inlet': ['Entrada de ar externo', 'Guia o ar aspirado pelo ventilador externo até a entrada do feixe tubular.'],
  'air-outlet': ['Saída de ar externo', 'Devolve ao ambiente o ar que atravessou os tubos.'],
  'terminal-box': ['Caixa de ligação principal', 'Aloja a entrada dos cabos e o conjunto de terminais.'],
  'terminal-lid': ['Tampa da caixa', 'Fecha o compartimento e permite acesso durante a manutenção.'],
  terminals: ['Terminais elétricos', 'Conectam a alimentação aos enrolamentos do estator.'],
  'temperature-sensors': ['Sensores de temperatura', 'Representam os sensores Pt100 que monitoram os enrolamentos e mancais.']
};

const ic611Groups = [
  ['casing', 'Carcaça', ['housing', 'service-panels']],
  ['base', 'Base modular', ['mounting-base']],
  ['stator', 'Estator', ['stator', 'windings']],
  ['rotor', 'Rotor de gaiola', ['rotor']],
  ['shaft', 'Eixo', ['shaft']],
  ['bearings', 'Rolamentos', ['front-bearing', 'rear-bearing']],
  ['endcaps', 'Tampas', ['front-shield', 'rear-shield']],
  ['fan', 'Ventilação', ['internal-fan', 'external-fan', 'air-ducts']],
  [
    'heat-exchanger',
    'Trocador de calor ar-ar',
    ['heat-exchanger', 'cooling-tubes', 'air-inlet', 'air-outlet']
  ],
  ['terminal', 'Caixa de ligação', ['terminal-box', 'terminal-lid', 'terminals']],
  ['sensors', 'Sensores de temperatura', ['temperature-sensors']]
];

const ic611GroupText = {
  casing: 'A estrutura modular protege as partes internas e sustenta o conjunto.',
  stator: 'O núcleo laminado e os enrolamentos formam o conjunto que produz o campo magnético.',
  bearings: 'Os rolamentos dianteiro e traseiro sustentam o eixo durante a rotação.',
  endcaps: 'As tampas fecham as extremidades da carcaça e posicionam os mancais.',
  fan: 'Dois ventiladores movimentam o ar em circuitos separados. O ar interno recircula pelo motor, e o externo atravessa os tubos do trocador.',
  'heat-exchanger': 'O ar ambiente atravessa os tubos. O ar interno passa ao redor deles e transfere calor sem se misturar ao ar externo.',
  terminal: 'O compartimento protege as conexões entre a alimentação e os enrolamentos.'
};
