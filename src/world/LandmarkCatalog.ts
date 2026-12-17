export type LandmarkCategory =
  | 'park'
  | 'junction'
  | 'corridor'
  | 'mall'
  | 'station'
  | 'airport'
  | 'museum'
  | 'school'
  | 'temple';

export interface RajkotLandmarkDef {
  id: string;
  name: string;
  gujaratiName: string;
  category: LandmarkCategory;
  x: number;
  z: number;
  lat: number;
  lon: number;
  chunkKey: string;
  inStarterArea: boolean;
  discoverRadius: number;
  replacedBuildingIds?: number[];
  description: string;
  sourceNote: string;
}

export interface OutOfBoundsLandmarkDef {
  id: string;
  name: string;
  gujaratiName: string;
  lat: number;
  lon: number;
  x: number;
  z: number;
  reason: string;
}

/**
 * Geographically verified Rajkot landmarks aligned to the OSM chunk coordinate frame:
 * Manifest origin = (22.296°N, 70.792°E), 10×10 km bounds X,Z ∈ [-5000, +5000].
 */
export const RAJKOT_LANDMARKS: RajkotLandmarkDef[] = [
  {
    id: 'race-course',
    name: 'Race Course',
    gujaratiName: 'રેસકોર્સ બગીચો અને સ્ટેડિયમ',
    category: 'park',
    x: -134,
    z: -405,
    lat: 22.2996,
    lon: 70.7907,
    chunkKey: 'c_-1_-1',
    inStarterArea: true,
    discoverRadius: 95,
    replacedBuildingIds: [1009993623],
    description:
      'Historic circular public park complex featuring the central heritage fountain promenade, Veer Savarkar Indoor Stadium, and Scindia Cricket Ground.',
    sourceNote: 'OSM areas 465388301, 1009993622 & building 1009993623 (procedural architectural recreation).',
  },
  {
    id: 'kotecha-chowk',
    name: 'Kotecha Chowk',
    gujaratiName: 'કોટેચા ચોક',
    category: 'junction',
    x: -948,
    z: 339,
    lat: 22.2929,
    lon: 70.7828,
    chunkKey: 'c_-1_0',
    inStarterArea: true,
    discoverRadius: 65,
    description:
      'Iconic Kalawad Road Underpass commercial junction linking Amin Marg and University Road with overhead civic gantry and roadside plaza.',
    sourceNote: 'OSM Kalawad Road Underpass junction (-948, 339) in c_-1_0.',
  },
  {
    id: 'yagnik-road',
    name: 'Dr. Yagnik Road',
    gujaratiName: 'ડો. યાજ્ઞિક રોડ',
    category: 'corridor',
    x: 525,
    z: 440,
    lat: 22.2920,
    lon: 70.7971,
    chunkKey: 'c_0_0',
    inStarterArea: true,
    discoverRadius: 65,
    description:
      'Heart of central Rajkot commercial boulevard running from Malaviya Chowk past Ramkrishna Ashram.',
    sourceNote: 'OSM Dr. Yagnik Road spine (~525, 440) in c_0_0.',
  },
  {
    id: 'kalawad-road',
    name: 'Kalawad Road',
    gujaratiName: 'કાલાવડ રોડ',
    category: 'corridor',
    x: -1190,
    z: 495,
    lat: 22.2915,
    lon: 70.7804,
    chunkKey: 'c_-2_0',
    inStarterArea: false,
    discoverRadius: 75,
    description:
      'Major western educational and shopping arterial extending past Kotecha Chowk, KKV Circle, and Crystal Mall.',
    sourceNote: 'OSM Kalawad Road primary corridor in c_-2_0.',
  },
  {
    id: 'trikon-baug',
    name: 'Trikon Baug',
    gujaratiName: 'ત્રિકોણ બાગ',
    category: 'junction',
    x: 1102,
    z: 94,
    lat: 22.2952,
    lon: 70.8027,
    chunkKey: 'c_1_0',
    inStarterArea: false,
    discoverRadius: 65,
    description:
      'Historic triangular civic crossroads where Dhebar Road, Lakhajiraj Road, and MG Road converge, anchored by a Gujarati heritage clock archway.',
    sourceNote: 'OSM Dhebar Rd × Lakhaj Rai Rd intersection (1102, 94) in c_1_0.',
  },
  {
    id: 'jubilee-garden',
    name: 'Jubilee Garden',
    gujaratiName: 'જ્યુબિલી ગાર્ડન',
    category: 'park',
    x: 1034,
    z: -515,
    lat: 22.3006,
    lon: 70.8020,
    chunkKey: 'c_1_-1',
    inStarterArea: false,
    discoverRadius: 85,
    description:
      'Colonial-era city central garden surrounding Watson Museum with carved limestone entrance gates, lawns, and heritage Victorian bandstand.',
    sourceNote: 'OSM park polygon 468477776 (1034, -495) in c_1_-1.',
  },
  {
    id: 'watson-museum',
    name: 'Watson Museum',
    gujaratiName: 'વોટસન મ્યુઝિયમ',
    category: 'museum',
    x: 1019,
    z: -469,
    lat: 22.3002,
    lon: 70.8019,
    chunkKey: 'c_1_-1',
    inStarterArea: false,
    discoverRadius: 65,
    replacedBuildingIds: [1192158114],
    description:
      'Founded in 1888 inside Jubilee Garden; Indo-Saracenic sandstone museum featuring twin arched verandahs, corner turrets, and central dome.',
    sourceNote: 'OSM museum footprint 1192158114 (42×72m) in c_1_-1 (procedural historical reconstruction).',
  },
  {
    id: 'alfred-high-school',
    name: 'Alfred High School (Gandhi Museum)',
    gujaratiName: 'આલ્ફ્રેડ હાઇસ્કૂલ · ગાંધી મ્યુઝિયમ',
    category: 'school',
    x: 981,
    z: -495,
    lat: 22.3004,
    lon: 70.8015,
    chunkKey: 'c_1_-1',
    inStarterArea: false,
    discoverRadius: 60,
    description:
      'Historic alma mater of Mahatma Gandhi along MG Road opposite Jubilee Garden, reconstructed with arched stone courtyard wing and Mangalore tile roof.',
    sourceNote: 'Placed at verified western Jubilee/MG Rd heritage campus plot (approximate procedural model; OSM tag absent).',
  },
  {
    id: 'rajkot-railway-station',
    name: 'Rajkot Railway Station',
    gujaratiName: 'રાજકોટ જંક્શન રેલ્વે સ્ટેશન',
    category: 'station',
    x: 1094,
    z: -1789.5,
    lat: 22.3123,
    lon: 70.8026,
    chunkKey: 'c_1_-2',
    inStarterArea: false,
    discoverRadius: 95,
    replacedBuildingIds: [1082451768],
    description:
      'Rajkot Junction broad-gauge railway terminal: 320 m heritage cream-sandstone station building with central clock tower and entrance portal, alongside verified OSM platforms and broad-gauge tracks.',
    sourceNote:
      'OSM train_station footprint 1082451768 & Rajkot Junction POI in c_1_-2; verified OSM railway tracks and platforms (1177943054/55) reconstructed alongside in VerifiedInfraData.ts.',
  },
  {
    id: 'swaminarayan-temple',
    name: 'BAPS Swaminarayan Mandir',
    gujaratiName: 'શ્રી સ્વામિનારાયણ મંદિર',
    category: 'temple',
    x: -1745,
    z: 1101,
    lat: 22.2861,
    lon: 70.7751,
    chunkKey: 'c_-2_1',
    inStarterArea: false,
    discoverRadius: 75,
    replacedBuildingIds: [475590831],
    description:
      'Pink-sandstone Swaminarayan temple compound on Kalawad Road featuring carved courtyard toran gate, mandapam hall, and triple shikhara spires.',
    sourceNote: 'OSM 31-vertex compound 475590831 (~36×81m principal-axis footprint) near KKV Chowk in c_-2_1.',
  },
  {
    id: 'ring-road-150ft',
    name: '150 Feet Ring Road (KKV Chowk)',
    gujaratiName: '૧૫૦ ફૂટ રીંગ રોડ · કેકેવી ચોક',
    category: 'corridor',
    x: -1741,
    z: 1158,
    lat: 22.2856,
    lon: 70.7751,
    chunkKey: 'c_-2_1',
    inStarterArea: false,
    discoverRadius: 75,
    description:
      'Major BRTS multi-lane ring arterial gateway at KKV Chowk / Kalawad Road intersection.',
    sourceNote: 'OSM 150 Foot Ring Road × KKV Hall POI alignment in c_-2_1.',
  },
  {
    id: 'crystal-mall',
    name: 'Crystal Mall',
    gujaratiName: 'ક્રિસ્ટલ મોલ · કાલાવડ રોડ',
    category: 'mall',
    x: -2403,
    z: 1427,
    lat: 22.2832,
    lon: 70.7687,
    chunkKey: 'c_-3_1',
    inStarterArea: false,
    discoverRadius: 70,
    replacedBuildingIds: [1840408778],
    description:
      'Contemporary glass-and-ACP shopping mall complex fronting Kalawad Road with illuminated evening atrium canopy.',
    sourceNote: 'Kalawad Rd commercial parcel 1840408778 (~29×29m principal-axis footprint) in c_-3_1 (procedural recreation).',
  },
  {
    id: 'nanavati-chowk',
    name: 'Nanavati Chowk',
    gujaratiName: 'નાણાવટી ચોક',
    category: 'junction',
    x: -2431.6,
    z: -1034.1,
    lat: 22.3053,
    lon: 70.7684,
    chunkKey: 'c_-3_-2',
    inStarterArea: false,
    discoverRadius: 65,
    replacedBuildingIds: [-187701519197987, -67881821527911],
    description:
      'Major 150 Feet Ring Road BRTS junction linking Gandhigram and Girirajnagar beside Sterling Hospital and Wings IVF Medical Hub.',
    sourceNote: 'OSM Nanavati Chowk roundabout 374237108 (-2431.6, -1034.1) & Sterling Hospital footprint -67881821527911 in c_-3_-2.',
  },
  {
    id: 'ramapir-chowk',
    name: 'Ramapir Chowk',
    gujaratiName: 'રામાપીર ચોક',
    category: 'junction',
    x: -2493.5,
    z: -1681.5,
    lat: 22.31119,
    lon: 70.76779,
    chunkKey: 'c_-3_-2',
    inStarterArea: false,
    discoverRadius: 65,
    description:
      '150 Feet Ring Road roundabout in west Rajkot, on the trunk arterial between Nanavati Chowk and the northern ring-road circle, where the dual carriageways meet the local residential grid.',
    sourceNote:
      'OSM trunk roundabout 374201277 (centroid -2493.5, -1681.5) and its connecting trunk/residential ways. The junction was identified as Ramapir Chowk by the project owner from Google Maps (listing pin 22.3116, 70.7663, about 150 m west); no Google geometry was copied. Island, paving and furniture are procedural recreations, not surveyed structures.',
  },
  {
    id: 'raiya-circle',
    name: 'Raiya Circle',
    gujaratiName: 'રૈયા ચોકડી',
    category: 'junction',
    x: -2285,
    z: 198,
    lat: 22.2942,
    lon: 70.7698,
    chunkKey: 'c_-3_0',
    inStarterArea: false,
    discoverRadius: 70,
    description:
      'Major western roundabout interchange uniting Raiya Road and 150 Feet Ring Road with central civic fountain monument.',
    sourceNote: 'OSM Raiya Telephone Exchange Circle roundabout (-2285, 198) in c_-3_0.',
  },
  {
    id: 'rajkot-old-airport',
    name: 'Rajkot Old Airport (Civil Aerodrome)',
    gujaratiName: 'રાજકોટ જૂનું એરપોર્ટ',
    category: 'airport',
    x: -1006,
    z: -1419,
    lat: 22.3088,
    lon: 70.7822,
    chunkKey: 'c_-2_-2',
    inStarterArea: false,
    discoverRadius: 110,
    replacedBuildingIds: [891069910],
    description:
      'Historic Rajkot Civil Aerodrome terminal & single-runway airside apron bordering Jamnagar Road / Airport Road (distinct from Rajkot International Airport at Hirasar 20 km east).',
    sourceNote:
      'OSM terminal footprint 891069910 (-1004, -1420) and real tower building 911843895; verified OSM runway 891069901 (05/23) and aeroway aprons/taxiways rebuilt from live Overpass/OSM geometry. 45 m runway width, markings, fences and parked aircraft are procedural approximations.',
  },
];

/**
 * Landmarks outside the existing [-5000, +5000] 10×10 km grid bounds.
 * Documented transparently for future map expansion rather than faking coordinates inside bounds.
 */
export const OUT_OF_BOUNDS_LANDMARKS: OutOfBoundsLandmarkDef[] = [
  {
    id: 'rajkot-intl-airport',
    name: 'Rajkot International Airport (Hirasar)',
    gujaratiName: 'રાજકોટ આંતરરાષ્ટ્રીય હવાઈમથક (હિરાસર)',
    lat: 22.3090,
    lon: 70.9900,
    x: 20393,
    z: -1447,
    reason: 'Located at X = +20,393 m (~20.4 km ENE near Hirasar along NH-27); outside the 10×10 km city grid and reserved for regional expansion.',
  },
  {
    id: 'atal-sarovar',
    name: 'Atal Sarovar (Smart City)',
    gujaratiName: 'અટલ સરોવર',
    lat: 22.3072,
    lon: 70.7429,
    x: -5057,
    z: -1247,
    reason: 'Located at X = -5,057 m (west of the -5,000 m 10×10 km boundary); reserved for West Smart City expansion.',
  },
  {
    id: 'aji-dam',
    name: 'Aji Dam & Garden',
    gujaratiName: 'આજી ડેમ',
    lat: 22.2625,
    lon: 70.8442,
    x: 5376,
    z: 3729,
    reason: 'Located at X = +5,376 m, Z = +3,729 m (outside the +5,000 m east boundary); reserved for Southeast expansion.',
  },
];

export const REPLACED_LANDMARK_BUILDING_IDS = new Set<number>(
  RAJKOT_LANDMARKS.flatMap((l) => l.replacedBuildingIds ?? [])
);
