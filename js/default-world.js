/**
 * default-world.js — Dados padrão iniciais de Emelle Realista (2026 · ~450.000 habitantes · 24.487 edifícios · 15 distritos).
 */
window.EMELLE_DEFAULT_WORLD = {
  version: 1,
  cityName: "Emelle",
  subtitle: "Atlas Metropolitano (2026 · 450 mil hab.)",
  // 1.6m por unidade => área urbana ~10,4 km × 9,1 km (~95 km², porte real de Malmö / Gotemburgo!)
  metersPerUnit: 1.6,
  adminPin: "",
  poiCategories: [
    { id: "tavern", label: "Bar / Restaurante / Café", color: "#d97706", icon: "☕" },
    { id: "market", label: "Comércio / Centro", color: "#059669", icon: "🛍️" },
    { id: "noble", label: "Governo / Institucional", color: "#7c3aed", icon: "🏛️" },
    { id: "temple", label: "Religioso / Histórico", color: "#be123c", icon: "✦" },
    { id: "guard", label: "Polícia / Segurança", color: "#b91c1c", icon: "🛡️" },
    { id: "guild", label: "Corporação / Sindicato", color: "#0f766e", icon: "💼" },
    { id: "port", label: "Porto / Transporte", color: "#0284c7", icon: "⚓" },
    { id: "culture", label: "Educação / Cultura", color: "#4f46e5", icon: "🎓" },
    { id: "danger", label: "Zona de Risco / Mistério", color: "#991b1b", icon: "⚠️" },
    { id: "landmark", label: "Marco / Praça / Parque", color: "#b45309", icon: "★" }
  ],
  overlays: [
    {
      id: "wealth",
      name: "Renda e Prosperidade",
      icon: "💰",
      lowLabel: "Baixa renda",
      highLabel: "Alta renda",
      unit: "%",
      palette: [[185, 28, 28], [234, 179, 8], [16, 185, 129]],
      description: "Renda média, valor imobiliário e conservação urbana de cada distrito."
    },
    {
      id: "education",
      name: "Nível de Educação",
      icon: "🎓",
      lowLabel: "Baixo",
      highLabel: "Universitário",
      unit: "%",
      palette: [[148, 163, 184], [56, 189, 248], [67, 56, 202]],
      description: "Presença de universidades, escolas técnicas, bibliotecas e índice educacional."
    },
    {
      id: "crime",
      name: "Criminalidade",
      icon: "🗡️",
      lowLabel: "Seguro",
      highLabel: "Crítico",
      unit: "%",
      palette: [[34, 197, 94], [249, 115, 22], [153, 27, 27]],
      description: "Índice de ocorrências, crime organizado, contrabando e risco noturno."
    },
    {
      id: "security",
      name: "Policiamento e Segurança",
      icon: "🛡️",
      lowLabel: "Precário",
      highLabel: "Forte",
      unit: "%",
      palette: [[239, 68, 68], [250, 204, 21], [37, 99, 235]],
      description: "Tempo de resposta policial, monitoramento urbano e cobertura de patrulhas."
    }
  ],
  // 15 distritos reais de emelle (2).json — soma total ~450.000 habitantes
  districts: {
    "Old Town": {
      displayName: "Gamla Stan",
      faction: "Prefeitura de Emelle",
      population: "~32.000",
      description: "Núcleo histórico de Emelle com ruas de paralelepípedos, praças medievais preservadas, cafés, galerias e prédios dos séculos XVII–XIX adaptados à vida de 2026.",
      gmNotes: "",
      metrics: { wealth: 88, education: 86, crime: 22, security: 88 }
    },
    "Upper District": {
      displayName: "Vadburg",
      faction: "Conselho Metropolitano",
      population: "~26.000",
      description: "Colina nobre a oeste do centro, abrigando consulados, sedes governamentais, escritórios jurídicos e apartamentos históricos de alto padrão.",
      gmNotes: "",
      metrics: { wealth: 94, education: 92, crime: 12, security: 95 }
    },
    "Misty Road": {
      displayName: "Lottila",
      faction: "Associação Comercial Oeste",
      population: "~31.000",
      description: "Bairro vibrante de uso misto, restaurantes independentes, pequenas empresas e sobrados tradicionais ligando o centro ao litoral oeste.",
      gmNotes: "",
      metrics: { wealth: 66, education: 68, crime: 36, security: 64 }
    },
    "Port District": {
      displayName: "Södra Hamnen",
      faction: "Autoridade Portuária",
      population: "~34.000",
      description: "Grande hub marítimo de Emelle: terminais de balsas, docas renovadas com cafés e estúdios convivendo lado a lado com grandes armazéns logísticos.",
      gmNotes: "",
      metrics: { wealth: 62, education: 54, crime: 60, security: 58 }
    },
    "Milk Side": {
      displayName: "Larros",
      faction: "Distrito Cultural & Ribeirinho",
      population: "~29.000",
      description: "Bairro elegante ao longo da curva leste do rio, famoso por museus, livrarias, arquitetura nórdica restaurada e ciclovias à beira d'água.",
      gmNotes: "",
      metrics: { wealth: 82, education: 84, crime: 20, security: 82 }
    },
    "Bone Lodge": {
      displayName: "Verkstaden",
      faction: "Sindicatos Industriais",
      population: "~33.000",
      description: "Antigo bairro operário e de curtumes hoje em transição, mesclando galpões de tijolo aparente, oficinas mecânicas e novos conjuntos residenciais.",
      gmNotes: "",
      metrics: { wealth: 42, education: 44, crime: 62, security: 46 }
    },
    "Blackheart Gate": {
      displayName: "Järnporten",
      faction: "Eixo Logístico Leste",
      population: "~35.000",
      description: "Grande entroncamento rodoviário e ferroviário junto à saída sudeste da cidade, com hotéis, depósitos e intenso fluxo de caminhões e passageiros.",
      gmNotes: "",
      metrics: { wealth: 48, education: 46, crime: 56, security: 52 }
    },
    "Grey Side": {
      displayName: "Gråholmen",
      faction: "Polo Industrial Leste",
      population: "~38.000",
      description: "Extensa zona industrial, parques tecnológicos e blocos habitacionais de classe trabalhadora na porção leste da metrópole.",
      gmNotes: "",
      metrics: { wealth: 40, education: 42, crime: 64, security: 44 }
    },
    "Middle End": {
      displayName: "Norrmalm",
      faction: "Câmara de Comércio",
      population: "~36.000",
      description: "Denso distrito residencial e comercial ao norte de Gamla Stan, cheio de avenidas movimentadas, clínicas, mercados e vida noturna.",
      gmNotes: "",
      metrics: { wealth: 64, education: 66, crime: 40, security: 62 }
    },
    "Stormwell Wall": {
      displayName: "Stormvallen",
      faction: "Administração Norte",
      population: "~28.000",
      description: "Bairro marcado por trechos preservados das antigas muralhas urbanas, escolas técnicas e conjuntos habitacionais de tijolo costeiro.",
      gmNotes: "",
      metrics: { wealth: 52, education: 58, crime: 48, security: 56 }
    },
    "South Slums": {
      displayName: "Kvarnbacken",
      faction: "Disputa Local",
      population: "~44.000",
      description: "O distrito mais populoso e denso da periferia de Emelle, marcado por desigualdade, comércio informal vibrante e forte atuação de redes clandestinas.",
      gmNotes: "",
      metrics: { wealth: 18, education: 24, crime: 86, security: 20 }
    },
    "The Garden": {
      displayName: "Lundhagen",
      faction: "Campus & Residencial Norte",
      population: "~21.000",
      description: "Região arborizada no extremo norte cercada por parques, áreas agrícolas periurbanas, residências familiares e centros de pesquisa.",
      gmNotes: "",
      metrics: { wealth: 76, education: 88, crime: 18, security: 78 }
    },
    "Southern Emelle": {
      displayName: "Västermalm",
      faction: "Subprefeitura Oeste",
      population: "~27.000",
      description: "Vasta área residencial e de serviços a noroeste, mesclando condomínios contemporâneos tolivianos com bairros antigos de subúrbio.",
      gmNotes: "",
      metrics: { wealth: 54, education: 56, crime: 44, security: 54 }
    },
    "Silk Heath": {
      displayName: "Sidenheden",
      faction: "Marina & Polo Criativo",
      population: "~19.000",
      description: "Bairro costeiro contemporâneo no sudoeste, conhecido pela marina moderna, arquitetura toliviana recente em vidro e madeira e cafés à beira-mar.",
      gmNotes: "",
      metrics: { wealth: 84, education: 80, crime: 16, security: 84 }
    },
    "Green Square": {
      displayName: "Gröna Torget",
      faction: "Orla Sudeste",
      population: "~17.000",
      description: "Distrito costeiro tranquilo no extremo sudeste, com grandes praças, ciclovias marítimas e empreendimentos residenciais sustentáveis.",
      gmNotes: "",
      metrics: { wealth: 78, education: 76, crime: 20, security: 80 }
    }
  },
  // Categorias de imóveis / estabelecimentos (a cor do telhado identifica o tipo no mapa)
  buildingKinds: [
    { id: "shop", label: "Comércio / Loja", color: "#10b981" },
    { id: "services", label: "Serviços", color: "#0d9488" },
    { id: "residence", label: "Residência / Base", color: "#3b82f6" },
    { id: "mixed", label: "Uso Misto", color: "#ec4899" },
    { id: "industry", label: "Indústria", color: "#ea580c" },
    { id: "warehouse", label: "Armazém / Oficina", color: "#64748b" },
    { id: "civic", label: "Prédio Público", color: "#0284c7" },
    { id: "cultural", label: "Cultural", color: "#9333ea" },
    { id: "religious", label: "Religioso", color: "#be123c" },
    { id: "for_sale", label: "À Venda / Aluguel", color: "#eab308" }
  ],
  // Começa limpo para você cadastrar os imóveis da Emelle Realista
  buildings: {},
  // Alguns marcos iniciais de referência (100% editáveis ou removíveis)
  pois: [
    {
      id: "poi_central_sq",
      name: "Praça Central de Emelle",
      category: "landmark",
      x: -20,
      y: -40,
      description: "Marco zero metropolitano onde convergem as grandes avenidas de Emelle e as principais linhas de VLT.",
      tags: ["Centro", "Transporte", "Histórico"],
      imageUrl: "",
      gmNotes: "",
      secret: false
    },
    {
      id: "poi_city_hall",
      name: "Prefeitura & Conselho Metropolitano",
      category: "noble",
      x: -475,
      y: 80,
      description: "Sede administrativa da região metropolitana de Emelle (450 mil hab.), situada no alto de Vadburg.",
      tags: ["Governo", "Vadburg"],
      imageUrl: "",
      gmNotes: "",
      secret: false
    },
    {
      id: "poi_port_terminal",
      name: "Terminal Marítimo de Emelle",
      category: "port",
      x: 45,
      y: 680,
      description: "Principal terminal de balsas urbanas, ferries regionais e conexões portuárias da baía.",
      tags: ["Porto", "Balsas", "2026"],
      imageUrl: "",
      gmNotes: "",
      secret: false
    }
  ],
  // As 9 artérias principais de emelle (2).json (clique para renomear no Modo Gestor)
  streets: [
    { id: "st_r0", name: "Avenida do Portão Leste", type: "avenue", baseRoadIndex: 0, points: null, description: "Grande eixo ligando o centro ao Järnporten e a rodovia sudeste." },
    { id: "st_r1", name: "Gråholmsvägen", type: "avenue", baseRoadIndex: 1, points: null, description: "Corredor industrial e comercial cruzando a zona leste." },
    { id: "st_r2", name: "Avenida da Neblina", type: "avenue", baseRoadIndex: 2, points: null, description: "Principal artéria oeste rumo à Lottila e Sidenheden." },
    { id: "st_r3", name: "Avenida dos Jardins", type: "avenue", baseRoadIndex: 3, points: null, description: "Eixo norte-noroeste atravessando a Kvarnbacken até Lundhagen." },
    { id: "st_r4", name: "Avenida Stormwell", type: "avenue", baseRoadIndex: 4, points: null, description: "Grande avenida norte-sul cortando o Norrmalm e a Stormvallen." },
    { id: "st_r5", name: "Estrada de Västermalm", type: "avenue", baseRoadIndex: 5, points: null, description: "Via arterial noroeste ligando a Gamla Stan a Västermalm." },
    { id: "st_r6", name: "Gröna Torget Allé", type: "avenue", baseRoadIndex: 6, points: null, description: "Avenida costeira ligando o Järnporten a Gröna Torget." },
    { id: "st_r7", name: "Anel Viário Nordeste", type: "avenue", baseRoadIndex: 7, points: null, description: "Via expressa conectando o Norrmalm ao polo industrial nordeste." },
    { id: "st_r8", name: "Alameda de Vadburg", type: "street", baseRoadIndex: 8, points: null, description: "Subida arborizada de Gamla Stan até a sede de Vadburg." }
  ],
  // 2 linhas metropolitanas de exemplo (alinhadas às vias e ao rio real de emelle (2).json)
  transitLines: [
    {
      id: "tr_vlt1",
      code: "VLT 1",
      name: "Linha Leste–Oeste (Charneca – Portão Leste)",
      mode: "tram",
      color: "#e11d48",
      style: "solid",
      fare: "35 coroas",
      frequency: "A cada 6 min",
      description: "Bonde elétrico moderno (VLT) ligando a orla oeste, Vadburg, Gamla Stan e o eixo leste.",
      visible: true,
      points: [
        [-1860, 835],
        [-1080, 130],
        [-475, 80],
        [-18, -41],
        [570, -60],
        [1290, 610],
        [2080, 1025]
      ],
      stops: [
        { name: "Sidenheden Marina", x: -1860, y: 835 },
        { name: "Lottila", x: -1080, y: 130 },
        { name: "Vadburg", x: -475, y: 80 },
        { name: "Praça Central (Integração)", x: -18, y: -41 },
        { name: "Järnporten", x: 1290, y: 610 },
        { name: "Gröna Torget", x: 2080, y: 1025 }
      ]
    },
    {
      id: "tr_ferry1",
      code: "B1",
      name: "Balsa Elétrica do Rio Emelle",
      mode: "ferry",
      color: "#0284c7",
      style: "dashed",
      fare: "35 coroas",
      frequency: "A cada 12 min",
      description: "Catamarãs elétricos integrados ao bilhete metropolitano conectando o Porto, Larros e os bairros ribeirinhos do norte.",
      visible: true,
      points: [
        [-686, 752],
        [-132, 508],
        [337, 409],
        [633, -43],
        [353, -323],
        [-102, -469],
        [-343, -722],
        [-235, -1321],
        [-644, -2037]
      ],
      stops: [
        { name: "Cais Oeste / Porto", x: -686, y: 752 },
        { name: "Södra Hamnen Terminal", x: 337, y: 409 },
        { name: "Larros Kaj", x: 633, y: -43 },
        { name: "Norrmalmsbron", x: -343, y: -722 },
        { name: "Embarcadouro Norte", x: -644, y: -2037 }
      ]
    }
  ]
};
