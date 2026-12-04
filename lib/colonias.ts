export type ColoniaSugerida = {
  label: string
  zona: 'queretaro' | 'monterrey' | 'puebla'
  ciudad: string
  lat: number
  lng: number
}

export const COLONIAS: ColoniaSugerida[] = [
  // ── Querétaro ─────────────────────────────────────────────────────────────
  { label: 'Centro Histórico',    zona: 'queretaro', ciudad: 'Querétaro', lat: 20.5881, lng: -100.3900 },
  { label: 'Centro Sur',          zona: 'queretaro', ciudad: 'Querétaro', lat: 20.5650, lng: -100.3850 },
  { label: 'Corregidora',         zona: 'queretaro', ciudad: 'Querétaro', lat: 20.5167, lng: -100.4417 },
  // Del link que compartio el equipo: maps.app.goo.gl/KPAQJT6pT7idETTE8 →
  // El Campanario, Santiago de Queretaro. Ya estaba en ZONAS_INTERES (lo que
  // busca el cliente) pero no aqui, que es de donde se escoge al dar de alta.
  { label: 'El Campanario',       zona: 'queretaro', ciudad: 'Querétaro', lat: 20.616844, lng: -100.349296 },
  { label: 'Juriquilla',          zona: 'queretaro', ciudad: 'Querétaro', lat: 20.7050, lng: -100.4550 },
  { label: 'El Marqués',          zona: 'queretaro', ciudad: 'Querétaro', lat: 20.6167, lng: -100.2800 },
  { label: 'Zibatá',              zona: 'queretaro', ciudad: 'Querétaro', lat: 20.6800, lng: -100.3400 },
  { label: 'El Refugio',              zona: 'queretaro', ciudad: 'Querétaro', lat: 20.6300, lng: -100.3700 },
  { label: 'Nuevo Refugio',           zona: 'queretaro', ciudad: 'Querétaro', lat: 20.6380, lng: -100.3620 },
  { label: 'El Refugio Residencial',  zona: 'queretaro', ciudad: 'Querétaro', lat: 20.6270, lng: -100.3680 },
  { label: 'Refugio de los Sauces',   zona: 'queretaro', ciudad: 'Querétaro', lat: 20.6320, lng: -100.3640 },
  { label: 'Villas del Refugio',      zona: 'queretaro', ciudad: 'Querétaro', lat: 20.6498, lng: -100.3360 },
  { label: 'La Vista Residencial',    zona: 'queretaro', ciudad: 'Querétaro', lat: 20.6180, lng: -100.4280 },
  { label: 'Altozano',                zona: 'queretaro', ciudad: 'Querétaro', lat: 20.5230, lng: -100.3380 },
  { label: 'Ciudad del Sol',          zona: 'queretaro', ciudad: 'Querétaro', lat: 20.5650, lng: -100.4100 },
  { label: 'Ciudad Meseta',           zona: 'queretaro', ciudad: 'Querétaro', lat: 20.6136, lng: -100.5019 },
  { label: 'Candiles',            zona: 'queretaro', ciudad: 'Querétaro', lat: 20.6100, lng: -100.4200 },
  { label: 'Constituyentes',      zona: 'queretaro', ciudad: 'Querétaro', lat: 20.5950, lng: -100.4100 },
  { label: 'Cumbres',             zona: 'queretaro', ciudad: 'Querétaro', lat: 20.6500, lng: -100.4300 },
  { label: 'Milenio',             zona: 'queretaro', ciudad: 'Querétaro', lat: 20.5750, lng: -100.4200 },
  { label: 'Santa Fe',            zona: 'queretaro', ciudad: 'Querétaro', lat: 20.5500, lng: -100.4100 },
  { label: 'Interlomas',          zona: 'queretaro', ciudad: 'Querétaro', lat: 20.6950, lng: -100.4600 },
  { label: 'Pedregal',            zona: 'queretaro', ciudad: 'Querétaro', lat: 20.5400, lng: -100.4000 },
  { label: 'Lomas de Juriquilla', zona: 'queretaro', ciudad: 'Querétaro', lat: 20.7100, lng: -100.4600 },
  { label: 'San Juan del Río',    zona: 'queretaro', ciudad: 'Querétaro', lat: 20.3833, lng: -99.9833  },
  { label: 'Tequisquiapan',       zona: 'queretaro', ciudad: 'Querétaro', lat: 20.5167, lng: -99.8833  },
  { label: 'Cimatario',           zona: 'queretaro', ciudad: 'Querétaro', lat: 20.5600, lng: -100.4050 },
  { label: 'Hércules',            zona: 'queretaro', ciudad: 'Querétaro', lat: 20.6050, lng: -100.3950 },
  { label: 'Punta Juriquilla',    zona: 'queretaro', ciudad: 'Querétaro', lat: 20.7200, lng: -100.4650 },
  // ── El Marqués / Zakia ────────────────────────────────────────────────────
  { label: 'El Mirador',                zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6150, lng: -100.2950 },
  { label: 'Ciudad Maderas',            zona: 'queretaro', ciudad: 'El Marqués', lat: 20.5578, lng: -100.2821 },
  { label: 'Zakia',                     zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6380, lng: -100.2340 },
  { label: 'Punta del Este',            zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6360, lng: -100.2430 },
  { label: 'Los Olvera',                zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6220, lng: -100.2180 },
  { label: 'Real del Marqués',          zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6170, lng: -100.2760 },
  { label: 'Haciendas del Marqués',     zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6240, lng: -100.2810 },
  { label: 'La Cañada',                 zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6350, lng: -100.2520 },
  { label: 'Jardines del Marqués',      zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6210, lng: -100.2680 },
  { label: 'Villas del Parque',         zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6280, lng: -100.2590 },
  { label: 'El Salitre',                zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6510, lng: -100.2290 },
  { label: 'Puerta Real',               zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6140, lng: -100.2650 },
  { label: 'Misión San Jerónimo',       zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6290, lng: -100.2470 },
  { label: 'Nuevo México',              zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6450, lng: -100.2310 },
  { label: 'Ciprés Residencial',        zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6190, lng: -100.2520 },
  { label: 'Colinas del Marqués',       zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6160, lng: -100.2580 },
  { label: 'Santa Bárbara',             zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6260, lng: -100.2720 },
  { label: 'El Paraíso',                zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6200, lng: -100.2410 },
  { label: 'Balvanera',                 zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6380, lng: -100.4340 },
  { label: 'El Colorado',               zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6420, lng: -100.2250 },
  { label: 'La Loma',                   zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6320, lng: -100.2440 },
  { label: 'Sendero del Marqués',       zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6340, lng: -100.2400 },
  { label: 'Fracc. El Marqués',         zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6167, lng: -100.2800 },
  { label: 'San Isidro El Marqués',     zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6400, lng: -100.2600 },
  { label: 'Prados del Marqués',        zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6230, lng: -100.2620 },
  { label: 'Vista Hermosa',             zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6300, lng: -100.2500 },
  { label: 'Los Mezquites',             zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6350, lng: -100.2350 },
  { label: 'El Mayorazgo',              zona: 'queretaro', ciudad: 'El Marqués', lat: 20.6550, lng: -100.2850 },
  // ── Monterrey ─────────────────────────────────────────────────────────────
  { label: 'San Pedro Garza García', zona: 'monterrey', ciudad: 'Monterrey', lat: 25.6500, lng: -100.4000 },
  { label: 'Santa Catarina',      zona: 'monterrey', ciudad: 'Monterrey', lat: 25.6731, lng: -100.4569 },
  { label: 'Guadalupe',           zona: 'monterrey', ciudad: 'Monterrey', lat: 25.6739, lng: -100.2533 },
  { label: 'Apodaca',             zona: 'monterrey', ciudad: 'Monterrey', lat: 25.7847, lng: -100.1875 },
  { label: 'San Nicolás',         zona: 'monterrey', ciudad: 'Monterrey', lat: 25.7444, lng: -100.3036 },
  { label: 'Escobedo',            zona: 'monterrey', ciudad: 'Monterrey', lat: 25.7978, lng: -100.3336 },
  { label: 'Cumbres',             zona: 'monterrey', ciudad: 'Monterrey', lat: 25.7500, lng: -100.3800 },
  { label: 'Valle Oriente',       zona: 'monterrey', ciudad: 'Monterrey', lat: 25.6400, lng: -100.3500 },
  { label: 'Centro MTY',          zona: 'monterrey', ciudad: 'Monterrey', lat: 25.6866, lng: -100.3161 },
  // ── Puebla ────────────────────────────────────────────────────────────────
  { label: 'Cholula',             zona: 'puebla', ciudad: 'Puebla', lat: 19.0556, lng: -98.3014 },
  { label: 'Angelópolis',         zona: 'puebla', ciudad: 'Puebla', lat: 19.0167, lng: -98.2500 },
  { label: 'Atlixco',             zona: 'puebla', ciudad: 'Puebla', lat: 18.9083, lng: -98.4386 },
  { label: 'Tehuacán',            zona: 'puebla', ciudad: 'Puebla', lat: 18.4617, lng: -97.3939 },
  { label: 'Centro Puebla',       zona: 'puebla', ciudad: 'Puebla', lat: 19.0414, lng: -98.2063 },
  { label: 'Lomas de Angelópolis',zona: 'puebla', ciudad: 'Puebla', lat: 19.0050, lng: -98.2600 },
]
