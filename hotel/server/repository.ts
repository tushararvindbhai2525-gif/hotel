import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  AuditLogRecord,
  BillRecord,
  BillRequest,
  CustomerRecord,
  FoodType,
  LocationCheckRecord,
  MenuCategory,
  MenuItem,
  OrderRecord,
  PaymentRecord,
  Restaurant,
  StaffRole,
  StaffUser,
  StaffOverrideCode,
  StaffAssistanceRequest,
  TableRecord,
  TableSession,
} from '../src/shared/types';
import { defaultPermissionsForRole, generateOpaqueToken, hashPassword, hashQrToken } from './auth';

export interface DatabaseState {
  restaurants: Restaurant[];
  staff: StaffUser[];
  tables: TableRecord[];
  menuCategories: MenuCategory[];
  menuItems: MenuItem[];
  customers: CustomerRecord[];
  tableSessions: TableSession[];
  orders: OrderRecord[];
  billRequests: BillRequest[];
  staffAssistanceRequests: StaffAssistanceRequest[];
  bills: BillRecord[];
  payments: PaymentRecord[];
  locationChecks: LocationCheckRecord[];
  staffOverrideCodes: StaffOverrideCode[];
  auditLogs: AuditLogRecord[];
  counters: {
    orderSeq: number;
    billSeq: number;
  };
}

function createInitialSeedState(): DatabaseState {
  const now = new Date().toISOString();
  const restaurantId = 'rest_saffron_ember';

  const restaurant: Restaurant = {
    id: restaurantId,
    name: 'Saffron & Ember Kitchen',
    slug: 'saffron-ember',
    logoUrl: '/src/assets/images/restaurant_hero_table_1795940206031.jpg',
    tagline: 'Modern Indian Tandoor & Regional Plates · Mumbai',
    address: '14 Pali Hill Courtyard, Bandra West, Mumbai 400050',
    phone: '+91 22 2600 4812',
    email: 'hello@saffronember.in',
    gstin: '27AAACS1234F1Z5',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    openingHours: [
      { day: 'Mon - Fri', open: '12:00', close: '23:30', closed: false },
      { day: 'Sat - Sun', open: '11:30', close: '00:00', closed: false },
    ],
    isOpen: true,
    acceptingOrders: true,
    ownerSignupCompleted: false,
    settings: {
      taxRules: [
        {
          id: 'tax_cgst',
          name: 'CGST',
          rateBasisPoints: 250, // 2.5%
          taxCode: 'STANDARD',
          inclusive: false,
          active: true,
        },
        {
          id: 'tax_sgst',
          name: 'SGST',
          rateBasisPoints: 250, // 2.5%
          taxCode: 'STANDARD',
          inclusive: false,
          active: true,
        },
      ],
      serviceCharge: {
        enabled: false,
        rateBasisPoints: 500,
        label: 'Service Charge (Optional)',
        applyBeforeTax: false,
      },
      geofence: {
        mode: 'RADIUS',
        // Default Bandra West demo coordinates; owner can update to live location in Settings
        centerLat: 19.0607,
        centerLng: 72.8295,
        radiusMeters: 150,
        polygon: [],
        maxAccuracyMeters: 100,
        sessionValidityMinutes: 10,
        enforceGeofence: true,
      },
      allowOrdersDuringBillRequest: true,
      invoicePrefix: 'SE-26',
      invoiceFooter: 'Thank you for dining at Saffron & Ember Kitchen. Prices inclusive of hospitality care.',
      qrPolicy: 'STATIC_TOKEN',
      directUpiVpa: '',
    },
    createdAt: now,
    updatedAt: now,
  };

  // Optional env-configured owner bootstrap (never hardcoded password)
  const staff: StaffUser[] = [];
  if (process.env.ADMIN_BOOTSTRAP_EMAIL && process.env.ADMIN_BOOTSTRAP_PASSWORD) {
    staff.push({
      id: 'staff_owner_env',
      restaurantId,
      displayName: 'Restaurant Owner',
      email: process.env.ADMIN_BOOTSTRAP_EMAIL.trim().toLowerCase(),
      role: StaffRole.OWNER,
      permissions: defaultPermissionsForRole(StaffRole.OWNER),
      active: true,
      passwordHash: hashPassword(process.env.ADMIN_BOOTSTRAP_PASSWORD),
      createdAt: now,
      updatedAt: now,
    });
  }

  const tableConfigs = [
    { id: 'tbl_01', tableNumber: 'T01', displayName: 'Table 01 · Courtyard Window', capacity: 4, section: 'Courtyard' },
    { id: 'tbl_02', tableNumber: 'T02', displayName: 'Table 02 · Courtyard Center', capacity: 4, section: 'Courtyard' },
    { id: 'tbl_03', tableNumber: 'T03', displayName: 'Table 03 · Tandoor Counter', capacity: 2, section: 'Main Hall' },
    { id: 'tbl_04', tableNumber: 'T04', displayName: 'Table 04 · Brass Booth', capacity: 6, section: 'Main Hall' },
    { id: 'tbl_05', tableNumber: 'T05', displayName: 'Table 05 · Mezzanine', capacity: 4, section: 'Upper Deck' },
    { id: 'tbl_06', tableNumber: 'T06', displayName: 'Table 06 · Private Alcove', capacity: 8, section: 'Upper Deck' },
  ];

  const tables: TableRecord[] = tableConfigs.map((cfg) => {
    const rawToken = generateOpaqueToken(18);
    return {
      ...cfg,
      restaurantId,
      active: true,
      currentSessionId: null,
      qrTokenHash: hashQrToken(rawToken),
      qrPreviewToken: rawToken,
      qrVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
  });

  const menuCategories: MenuCategory[] = [
    {
      id: 'cat_starters',
      restaurantId,
      name: 'Small Plates & Tandoor',
      description: 'Charcoal-grilled kebabs and crisp street-inspired starters',
      displayOrder: 1,
      active: true,
      archived: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'cat_mains',
      restaurantId,
      name: 'Signature Curries',
      description: 'Slow-simmered gravies finished with copper-pot spices',
      displayOrder: 2,
      active: true,
      archived: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'cat_biryani',
      restaurantId,
      name: 'Dum Biryani & Rice',
      description: 'Sealed earthen handi biryanis layered with aged basmati',
      displayOrder: 3,
      active: true,
      archived: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'cat_breads',
      restaurantId,
      name: 'Tandoor Breads',
      description: 'Hand-stretched naans, rotis, and flaky parathas',
      displayOrder: 4,
      active: true,
      archived: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'cat_desserts',
      restaurantId,
      name: 'Sweets & Chai',
      description: 'Warm Indian desserts and spiced house beverages',
      displayOrder: 5,
      active: true,
      archived: false,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const menuItems: MenuItem[] = [
    {
      id: 'item_paneer_tikka',
      restaurantId,
      categoryId: 'cat_starters',
      name: 'Smoked Malai Paneer Tikka',
      description: 'Cottage cheese cubes marinated in hung curd, roasted cumin, and Kashmiri chilli, served with mint chutney.',
      imageUrl: '/src/assets/images/dish_paneer_tikka_1795940206127.jpg',
      sku: 'ST-01',
      pricePaise: 36000,
      taxCode: 'STANDARD',
      foodType: FoodType.VEG,
      allergens: ['Dairy'],
      preparationTimeMinutes: 16,
      variants: [
        { id: 'v_reg', name: 'Half Portion (4 pcs)', priceDeltaPaise: 0, available: true },
        { id: 'v_lg', name: 'Full Platter (8 pcs)', priceDeltaPaise: 24000, available: true },
      ],
      addons: [
        { id: 'ad_chutney', name: 'Extra Mint & Tamarind Chutney', pricePaise: 3500, available: true },
        { id: 'ad_lachha', name: 'Masala Lachha Onion', pricePaise: 4000, available: true },
      ],
      available: true,
      soldOut: false,
      archived: false,
      displayOrder: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_chicken_tikka',
      restaurantId,
      categoryId: 'cat_starters',
      name: 'Charcoal Murgh Angaar',
      description: 'Boneless chicken thighs char-grilled over live embers with smoked paprika and crushed coriander.',
      sku: 'ST-02',
      pricePaise: 42000,
      taxCode: 'STANDARD',
      foodType: FoodType.NON_VEG,
      allergens: ['Dairy'],
      preparationTimeMinutes: 18,
      variants: [
        { id: 'v_reg', name: 'Regular (6 pcs)', priceDeltaPaise: 0, available: true },
        { id: 'v_lg', name: 'Sharing (10 pcs)', priceDeltaPaise: 26000, available: true },
      ],
      addons: [
        { id: 'ad_butter', name: 'Chaat Butter Glaze', pricePaise: 4500, available: true },
      ],
      available: true,
      soldOut: false,
      archived: false,
      displayOrder: 2,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_lotus_stem',
      restaurantId,
      categoryId: 'cat_starters',
      name: 'Crispy Honey-Chilli Lotus Stem',
      description: 'Crisp-fried kamal kakdi tossed with toasted sesame, spring greens, and mild jaggery glaze.',
      sku: 'ST-03',
      pricePaise: 32000,
      taxCode: 'STANDARD',
      foodType: FoodType.VEG,
      allergens: ['Sesame'],
      preparationTimeMinutes: 12,
      variants: [],
      addons: [{ id: 'ad_cashew', name: 'Roasted Cashew Crunch', pricePaise: 5500, available: true }],
      available: true,
      soldOut: false,
      archived: false,
      displayOrder: 3,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_butter_chicken',
      restaurantId,
      categoryId: 'cat_mains',
      name: 'Old Delhi Murgh Makhani',
      description: 'Tandoor-roasted chicken tikka simmered in velvety heirloom tomato, cultured butter, and kasuri methi gravy.',
      imageUrl: '/src/assets/images/dish_butter_chicken_1795940204682.jpg',
      sku: 'MC-01',
      pricePaise: 48000,
      taxCode: 'STANDARD',
      foodType: FoodType.NON_VEG,
      allergens: ['Dairy', 'Tree Nuts'],
      preparationTimeMinutes: 20,
      variants: [
        { id: 'v_reg', name: 'Classic (Serves 1–2)', priceDeltaPaise: 0, available: true },
        { id: 'v_lg', name: 'Family Handi (Serves 3–4)', priceDeltaPaise: 34000, available: true },
      ],
      addons: [
        { id: 'ad_cream', name: 'Extra Cultured Butter & Cream', pricePaise: 4500, available: true },
        { id: 'ad_spice', name: 'Chef Spicy Tadka Finish', pricePaise: 2500, available: true },
      ],
      available: true,
      soldOut: false,
      archived: false,
      displayOrder: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_dal_makhani',
      restaurantId,
      categoryId: 'cat_mains',
      name: '24-Hour Charcoal Dal Makhani',
      description: 'Whole black urad lentils slow-cooked overnight on dying embers with white butter and ginger juliennes.',
      imageUrl: '/src/assets/images/dish_garlic_naan_dal_1795940206582.jpg',
      sku: 'MC-02',
      pricePaise: 38000,
      taxCode: 'STANDARD',
      foodType: FoodType.VEG,
      allergens: ['Dairy'],
      preparationTimeMinutes: 15,
      variants: [
        { id: 'v_reg', name: 'Regular Bowl', priceDeltaPaise: 0, available: true },
        { id: 'v_lg', name: 'Large Handi', priceDeltaPaise: 22000, available: true },
      ],
      addons: [{ id: 'ad_ghee', name: 'A2 Desi Ghee Tadka', pricePaise: 5000, available: true }],
      available: true,
      soldOut: false,
      archived: false,
      displayOrder: 2,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_paneer_lababdar',
      restaurantId,
      categoryId: 'cat_mains',
      name: 'Paneer Lababdar',
      description: 'Soft house-made paneer in caramelized onion-tomato masala with roasted capsicum and crushed coriander.',
      sku: 'MC-03',
      pricePaise: 39000,
      taxCode: 'STANDARD',
      foodType: FoodType.VEG,
      allergens: ['Dairy', 'Tree Nuts'],
      preparationTimeMinutes: 16,
      variants: [],
      addons: [],
      available: true,
      soldOut: false,
      archived: false,
      displayOrder: 3,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_hyderabadi_biryani',
      restaurantId,
      categoryId: 'cat_biryani',
      name: 'Hyderabadi Mutton Dum Biryani',
      description: 'Tender spiced lamb and saffron-infused basmati sealed under pastry crust, served with mirchi ka salan and burhani raita.',
      imageUrl: '/src/assets/images/dish_hyderabadi_biryani_1795940206319.jpg',
      sku: 'BR-01',
      pricePaise: 54000,
      taxCode: 'STANDARD',
      foodType: FoodType.NON_VEG,
      allergens: ['Dairy'],
      preparationTimeMinutes: 22,
      variants: [
        { id: 'v_reg', name: 'Single Handi', priceDeltaPaise: 0, available: true },
        { id: 'v_lg', name: 'Royal Handi (Serves 2–3)', priceDeltaPaise: 42000, available: true },
      ],
      addons: [
        { id: 'ad_egg', name: 'Boiled Masala Egg', pricePaise: 4000, available: true },
        { id: 'ad_raita', name: 'Extra Burhani Raita', pricePaise: 5000, available: true },
      ],
      available: true,
      soldOut: false,
      archived: false,
      displayOrder: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_subz_biryani',
      restaurantId,
      categoryId: 'cat_biryani',
      name: 'Subz Jackfruit & Saffron Biryani',
      description: 'Young jackfruit, seasonal vegetables, and rose-water basmati cooked on dum with mint and crispy shallots.',
      sku: 'BR-02',
      pricePaise: 41000,
      taxCode: 'STANDARD',
      foodType: FoodType.VEG,
      allergens: ['Dairy', 'Tree Nuts'],
      preparationTimeMinutes: 18,
      variants: [],
      addons: [{ id: 'ad_raita', name: 'Extra Cucumber Raita', pricePaise: 4500, available: true }],
      available: true,
      soldOut: false,
      archived: false,
      displayOrder: 2,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_garlic_naan',
      restaurantId,
      categoryId: 'cat_breads',
      name: 'Roasted Garlic & Coriander Naan',
      description: 'Crisp blistered sourdough-fermented tandoor naan brushed with roasted garlic butter.',
      sku: 'BD-01',
      pricePaise: 9500,
      taxCode: 'STANDARD',
      foodType: FoodType.VEG,
      allergens: ['Gluten', 'Dairy'],
      preparationTimeMinutes: 8,
      variants: [
        { id: 'v_1', name: '1 Piece', priceDeltaPaise: 0, available: true },
        { id: 'v_2', name: 'Basket of 3', priceDeltaPaise: 17000, available: true },
      ],
      addons: [{ id: 'ad_cheese', name: 'Aged Cheddar Stuffing', pricePaise: 6500, available: true }],
      available: true,
      soldOut: false,
      archived: false,
      displayOrder: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_lachha_paratha',
      restaurantId,
      categoryId: 'cat_breads',
      name: 'Flaky Whole-Wheat Lachha Paratha',
      description: 'Multi-layered crisp whole-wheat flatbread brushed with clarified butter.',
      sku: 'BD-02',
      pricePaise: 8500,
      taxCode: 'STANDARD',
      foodType: FoodType.VEG,
      allergens: ['Gluten', 'Dairy'],
      preparationTimeMinutes: 8,
      variants: [],
      addons: [],
      available: true,
      soldOut: false,
      archived: false,
      displayOrder: 2,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_gulab_jamun',
      restaurantId,
      categoryId: 'cat_desserts',
      name: 'Warm Saffron Gulab Jamun',
      description: 'Golden khoya dumplings steeped in Kashmiri saffron, green cardamom, and rose syrup with pistachios.',
      imageUrl: '/src/assets/images/dish_gulab_jamun_1795940207894.jpg',
      sku: 'DS-01',
      pricePaise: 19000,
      taxCode: 'STANDARD',
      foodType: FoodType.VEG,
      allergens: ['Dairy', 'Tree Nuts', 'Gluten'],
      preparationTimeMinutes: 7,
      variants: [],
      addons: [{ id: 'ad_rabdi', name: 'Warm Kesar Rabdi Pour', pricePaise: 7500, available: true }],
      available: true,
      soldOut: false,
      archived: false,
      displayOrder: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'item_masala_chai',
      restaurantId,
      categoryId: 'cat_desserts',
      name: 'Adrak Elaichi Kulhad Chai',
      description: 'Freshly brewed Assam tea simmered with crushed ginger, green cardamom, and whole milk.',
      sku: 'DS-02',
      pricePaise: 11000,
      taxCode: 'STANDARD',
      foodType: FoodType.VEG,
      allergens: ['Dairy'],
      preparationTimeMinutes: 6,
      variants: [],
      addons: [],
      available: true,
      soldOut: false,
      archived: false,
      displayOrder: 2,
      createdAt: now,
      updatedAt: now,
    },
  ];

  return {
    restaurants: [restaurant],
    staff,
    tables,
    menuCategories,
    menuItems,
    customers: [],
    tableSessions: [],
    orders: [],
    billRequests: [],
    staffAssistanceRequests: [],
    bills: [],
    payments: [],
    locationChecks: [],
    staffOverrideCodes: [],
    auditLogs: [],
    counters: {
      orderSeq: 1000,
      billSeq: 100,
    },
  };
}

class JsonFileRepository {
  private readonly filePath: string;
  private state: DatabaseState | null = null;
  private lockPromise: Promise<void> = Promise.resolve();

  constructor(dataDir = process.env.DATA_DIR || './data') {
    const resolvedDir = path.resolve(process.cwd(), dataDir);
    this.filePath = path.join(resolvedDir, 'restaurant-db.json');
  }

  private async ensureLoaded(): Promise<DatabaseState> {
    if (this.state) return this.state;
    const dir = path.dirname(this.filePath);
    await fs.mkdir(dir, { recursive: true });
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      this.state = JSON.parse(raw) as DatabaseState;
      if (!Array.isArray(this.state.restaurants)) this.state.restaurants = [];
      if (!Array.isArray(this.state.staff)) this.state.staff = [];
      if (!Array.isArray(this.state.tables)) this.state.tables = [];
      if (!Array.isArray(this.state.menuCategories)) this.state.menuCategories = [];
      if (!Array.isArray(this.state.menuItems)) this.state.menuItems = [];
      if (!Array.isArray(this.state.customers)) this.state.customers = [];
      if (!Array.isArray(this.state.tableSessions)) this.state.tableSessions = [];
      if (!Array.isArray(this.state.orders)) this.state.orders = [];
      if (!Array.isArray(this.state.billRequests)) this.state.billRequests = [];
      if (!Array.isArray(this.state.staffAssistanceRequests)) this.state.staffAssistanceRequests = [];
      if (!Array.isArray(this.state.bills)) this.state.bills = [];
      if (!Array.isArray(this.state.payments)) this.state.payments = [];
      if (!Array.isArray(this.state.locationChecks)) this.state.locationChecks = [];
      if (!Array.isArray(this.state.staffOverrideCodes)) this.state.staffOverrideCodes = [];
      if (!Array.isArray(this.state.auditLogs)) this.state.auditLogs = [];
      if (!this.state.counters) {
        this.state.counters = { orderSeq: 1000, billSeq: 100 };
      }
      // Ensure env owner bootstrap exists if configured and missing
      if (process.env.ADMIN_BOOTSTRAP_EMAIL && process.env.ADMIN_BOOTSTRAP_PASSWORD) {
        const email = process.env.ADMIN_BOOTSTRAP_EMAIL.trim().toLowerCase();
        const exists = this.state.staff.some((s) => s.role === StaffRole.OWNER && s.email === email);
        if (!exists && this.state.restaurants[0]) {
          const now = new Date().toISOString();
          this.state.staff.push({
            id: `staff_owner_${crypto.randomBytes(4).toString('hex')}`,
            restaurantId: this.state.restaurants[0].id,
            displayName: 'Restaurant Owner',
            email,
            role: StaffRole.OWNER,
            permissions: defaultPermissionsForRole(StaffRole.OWNER),
            active: true,
            passwordHash: hashPassword(process.env.ADMIN_BOOTSTRAP_PASSWORD),
            createdAt: now,
            updatedAt: now,
          });
          await this.persist(this.state);
        }
      }
      return this.state;
    } catch {
      const seed = createInitialSeedState();
      this.state = seed;
      await this.persist(seed);
      return seed;
    }
  }

  private async persist(state: DatabaseState): Promise<void> {
    const tmpPath = `${this.filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(state, null, 2), 'utf8');
    await fs.rename(tmpPath, this.filePath);
  }

  /**
   * Executes a read-only operation safely.
   */
  async read<T>(fn: (db: DatabaseState) => T | Promise<T>): Promise<T> {
    const db = await this.ensureLoaded();
    return fn(db);
  }

  /**
   * Serialized atomic write transaction to prevent concurrent session/order/bill race conditions.
   */
  async transaction<T>(fn: (db: DatabaseState) => T | Promise<T>): Promise<T> {
    let release!: () => void;
    const nextLock = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prevLock = this.lockPromise;
    this.lockPromise = nextLock;

    await prevLock;
    try {
      const db = await this.ensureLoaded();
      const result = await fn(db);
      await this.persist(db);
      return result;
    } finally {
      release();
    }
  }
}

export const dbRepo = new JsonFileRepository();
