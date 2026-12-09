export type UserRole = 'OWNER' | 'STAFF';

export interface AuthUser {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
}

export const SHEET_NAMES = [
  'Settings',
  'Customers',
  'Projects',
  'Enquiries',
  'Measurements',
  'Window_Documents',
  'Window_Document_Items',
  'Customer_Payments',
  'Hardware_Sales',
  'Hardware_Sale_Items',
  'Inventory_Master',
  'Window_Rate_Catalog',
  'Stock_Transactions',
  'Job_Material_Issues',
  'Job_Material_Usage',
  'Wastage',
  'Suppliers',
  'Purchases',
  'Supplier_Payments',
  'Employees',
  'Attendance',
  'Piecework_Records',
  'Payroll',
  'Income_Entries',
  'Expense_Entries',
  'Financial_Accounts',
  'Import_Review',
  'Sequence_Counters',
  'Audit_Log',
] as const;

export type SheetName = (typeof SHEET_NAMES)[number];

export const SHEET_HEADERS: Record<SheetName, string[]> = {
  Settings: ['id', 'key', 'value', 'category', 'updated_at', 'updated_by'],
  Customers: [
    'id', 'name', 'mobile', 'alternate_mobile', 'address', 'area',
    'site_address', 'gstin', 'notes', 'status', 'created_at', 'updated_at',
  ],
  Projects: [
    'id', 'project_ref', 'customer_id', 'title', 'site_address', 'area',
    'stage', 'rough_estimate', 'quoted_amount', 'approved_amount',
    'final_billed_amount', 'collected_amount', 'measurement_date',
    'installation_date', 'timeline_json', 'notes', 'status',
    'created_at', 'updated_at',
  ],
  Enquiries: [
    'id', 'enquiry_no', 'customer_id', 'project_id', 'enquiry_date',
    'mobile', 'site_address', 'area', 'requirement', 'window_material_type',
    'approx_quantity', 'description', 'rough_estimate_amount',
    'confirmation_status', 'follow_up_date', 'notes', 'status',
    'created_at', 'updated_at',
  ],
  Measurements: [
    'id', 'customer_id', 'project_id', 'window_code', 'room_location',
    'material', 'window_type', 'width_raw', 'height_raw', 'unit',
    'width_round_rule', 'height_round_rule', 'width_custom_ft', 'height_custom_ft',
    'width_exact_ft', 'height_exact_ft', 'width_billable_ft', 'height_billable_ft',
    'quantity', 'sqft_per_unit', 'total_sqft', 'measurement_date', 'notes',
    'status', 'created_at', 'updated_at',
  ],
  Window_Documents: [
    'id', 'doc_no', 'doc_type', 'revision_no', 'parent_doc_id', 'project_ref',
    'customer_id', 'project_id', 'doc_date', 'validity', 'party_name',
    'party_phone', 'party_gstin', 'party_address', 'gst_type', 'gst_rate',
    'discount_pct', 'discount_amount', 'transport_cost', 'misc_charges_json',
    'basic_value', 'taxable_value', 'cgst', 'sgst', 'igst', 'round_off',
    'grand_total', 'advance_paid', 'balance_due', 'total_pcs', 'total_area',
    'snapshot_json', 'doc_status', 'created_by', 'created_at', 'updated_at',
  ],
  Window_Document_Items: [
    'id', 'document_id', 'doc_no', 'code', 'material', 'window_type', 'name',
    'location', 'dim_unit', 'width_raw', 'height_raw', 'width_ft', 'height_ft',
    'qty', 'sqft_per_unit', 'total_sqft', 'pricing_mode', 'rate', 'line_amount',
    'color', 'profile', 'glass', 'mesh', 'created_at',
  ],
  Customer_Payments: [
    'id', 'receipt_no', 'customer_id', 'project_id', 'document_id',
    'hardware_sale_id', 'source_type', 'payment_date', 'amount',
    'payment_method', 'reference_no', 'payment_category', 'notes',
    'idempotency_key', 'status', 'created_by', 'created_at',
  ],
  Hardware_Sales: [
    'id', 'invoice_no', 'doc_type', 'customer_id', 'customer_name',
    'customer_phone', 'customer_gstin', 'sale_date', 'subtotal',
    'discount_amount', 'taxable_amount', 'cgst', 'sgst', 'igst',
    'grand_total', 'paid_amount', 'outstanding_amount', 'payment_status',
    'payment_method', 'notes', 'status', 'created_by', 'created_at', 'updated_at',
  ],
  Hardware_Sale_Items: [
    'id', 'sale_id', 'invoice_no', 'inventory_id', 'item_code', 'item_name',
    'unit', 'qty', 'master_rate', 'applied_rate', 'rate_overridden',
    'gst_rate', 'tax_amount', 'line_total', 'cost_snapshot', 'created_at',
  ],
  Inventory_Master: [
    'id', 'item_code', 'item_name', 'category', 'description', 'unit',
    'selling_price', 'cost_price', 'online_price', 'gst_rate',
    'opening_stock', 'available_stock', 'minimum_stock', 'preferred_supplier_id',
    'rate_history_json', 'active', 'created_at', 'updated_at',
  ],
  Window_Rate_Catalog: [
    'id', 'rate_code', 'window_name', 'material', 'rate_per_sqft', 'remarks',
    'rate_history_json', 'active', 'created_at', 'updated_at',
  ],
  Stock_Transactions: [
    'id', 'tx_date', 'inventory_id', 'item_code', 'item_name', 'tx_type',
    'direction', 'quantity', 'unit', 'unit_cost', 'reference_type',
    'reference_id', 'reference_no', 'project_id', 'notes', 'created_by', 'created_at',
  ],
  Job_Material_Issues: [
    'id', 'issue_no', 'project_id', 'customer_id', 'inventory_id', 'item_code',
    'item_name', 'unit', 'issued_qty', 'consumed_qty', 'returned_qty',
    'wasted_qty', 'remaining_qty', 'unit_cost_snapshot', 'issue_date',
    'reconciled', 'notes', 'status', 'created_by', 'created_at', 'updated_at',
  ],
  Job_Material_Usage: [
    'id', 'issue_id', 'project_id', 'inventory_id', 'item_name', 'unit',
    'consumed_qty', 'returned_qty', 'wasted_qty', 'usage_date', 'notes',
    'created_by', 'created_at',
  ],
  Wastage: [
    'id', 'project_id', 'issue_id', 'inventory_id', 'item_name', 'quantity',
    'unit', 'wastage_date', 'reason', 'estimated_cost', 'notes',
    'created_by', 'created_at',
  ],
  Suppliers: [
    'id', 'supplier_name', 'contact_person', 'mobile', 'address', 'gstin',
    'products_supplied', 'notes', 'active', 'created_at', 'updated_at',
  ],
  Purchases: [
    'id', 'purchase_no', 'supplier_id', 'supplier_name', 'invoice_no',
    'purchase_date', 'items_json', 'subtotal', 'gst_amount', 'total_amount',
    'paid_amount', 'outstanding_amount', 'payment_method', 'notes',
    'status', 'created_by', 'created_at', 'updated_at',
  ],
  Supplier_Payments: [
    'id', 'payment_no', 'supplier_id', 'purchase_id', 'payment_date',
    'amount', 'payment_method', 'reference_no', 'notes', 'status',
    'created_by', 'created_at',
  ],
  Employees: [
    'id', 'employee_code', 'name', 'mobile', 'address', 'joining_date',
    'work_type', 'payment_type', 'assigned_rate', 'payroll_frequency',
    'advance_balance', 'rate_history_json', 'active', 'notes',
    'created_at', 'updated_at',
  ],
  Attendance: [
    'id', 'employee_id', 'attendance_date', 'status', 'overtime_hours',
    'notes', 'correction_history_json', 'created_by', 'created_at', 'updated_at',
  ],
  Piecework_Records: [
    'id', 'employee_id', 'project_id', 'work_date', 'description',
    'completed_sqft', 'rate_per_sqft', 'amount', 'payroll_id', 'notes',
    'created_by', 'created_at',
  ],
  Payroll: [
    'id', 'payroll_no', 'employee_id', 'employee_name', 'payment_type',
    'period_start', 'period_end', 'frequency', 'payable_days',
    'overtime_hours', 'overtime_pay', 'piecework_sqft', 'rate_applied',
    'gross_earnings', 'advance_deduction', 'other_deductions', 'net_salary',
    'payment_date', 'payment_method', 'payment_status', 'notes',
    'created_by', 'created_at', 'updated_at',
  ],
  Income_Entries: [
    'id', 'entry_date', 'category', 'source_type', 'source_id', 'reference_no',
    'party_name', 'description', 'amount', 'payment_method', 'notes',
    'status', 'created_by', 'created_at',
  ],
  Expense_Entries: [
    'id', 'entry_date', 'entry_mode', 'category', 'payee_name', 'description',
    'payment_method', 'reference_no', 'project_id', 'amount', 'notes',
    'is_inventory_purchase', 'status', 'created_by', 'created_at',
  ],
  Financial_Accounts: [
    'id', 'account_code', 'account_name', 'account_type', 'sub_type',
    'opening_balance', 'current_balance', 'as_of_date', 'purchase_date',
    'depreciation_rate', 'notes', 'active', 'created_at', 'updated_at',
  ],
  Import_Review: [
    'id', 'batch_id', 'import_type', 'source_file', 'row_index', 'item_name',
    'selling_price', 'cost_price', 'online_price', 'rate_per_sqft', 'remarks',
    'unit', 'category', 'duplicate_flag', 'missing_price_flag', 'review_status',
    'promoted_record_id', 'reviewed_by', 'reviewed_at', 'created_at',
  ],
  Sequence_Counters: ['id', 'seq_key', 'prefix', 'current_value', 'padding', 'updated_at'],
  Audit_Log: [
    'id', 'timestamp', 'actor_id', 'actor_name', 'actor_role', 'action',
    'entity_type', 'entity_id', 'summary', 'details_json', 'status',
  ],
};

export interface ProjectStageConfig {
  id: string;
  name: string;
  order: number;
  active: boolean;
}

export const DEFAULT_PROJECT_STAGES: ProjectStageConfig[] = [
  'New Enquiry',
  'Rough Estimate Given',
  'Customer Interested',
  'Customer Confirmed',
  'Measurement Pending',
  'Measurement Scheduled',
  'Measurements Completed',
  'First Quotation Sent',
  'Revision Requested',
  'Revised Quotation Sent',
  'Final Quotation Approved',
  'Advance Received',
  'Material Procurement',
  'Material Issued',
  'Fabrication in Progress',
  'Fabrication Completed',
  'Quality Checking',
  'Ready for Installation',
  'Installation Scheduled',
  'Installation Completed',
  'Final Bill Generated',
  'Partially Paid',
  'Fully Paid',
  'Completed',
  'Cancelled / Lost',
].map((name, idx) => ({
  id: `stage_${idx + 1}`,
  name,
  order: idx + 1,
  active: true,
}));

export const DEFAULT_INVENTORY_UNITS = [
  'Pieces',
  'Running Feet',
  'Square Feet',
  'Metres',
  'Millimetres',
  'Kilograms',
  'Boxes',
  'Sets',
  'Rolls',
  'Lengths',
];

export const DEFAULT_PAYMENT_METHODS = ['Cash', 'UPI', 'Bank Transfer', 'Cheque'];

export const EXPENSE_CATEGORIES = [
  'Material purchases',
  'Employee wages',
  'Transportation',
  'Fuel',
  'Electricity',
  'Rent',
  'Tools and machinery',
  'Repairs',
  'Office expenses',
  'Miscellaneous',
];

export type FinancialAccountType = 'ASSET' | 'LIABILITY' | 'EQUITY';

export const FINANCIAL_ACCOUNT_SUBTYPES: Record<FinancialAccountType, string[]> = {
  ASSET: ['Cash & Bank', 'Fixed Asset', 'Other Current Asset'],
  LIABILITY: ['Current Liability', 'Long-Term Liability'],
  EQUITY: ['Owner Capital', 'Owner Drawings', 'Reserves'],
};

export const WASTAGE_REASONS = [
  'Cutting',
  'Wrong measurement',
  'Fabrication error',
  'Damage',
  'Transportation',
  'Installation',
  'Other',
];

export const CONFIRMATION_STATUSES = [
  'Pending Review',
  'Interested',
  'Not Interested',
  'Price Accepted',
  'Site Measurement Required',
  'Measurement Scheduled',
  'Measurement Completed',
];

export interface BusinessSettings {
  businessName: string;
  brandPrefix: string;
  brandSuffix: string;
  sub1: string;
  sub2: string;
  address: string;
  gstin: string;
  phone: string;
  email: string;
  logoData: string;
  bankAccName: string;
  bankBranch: string;
  bankAddr: string;
  bankAccNo: string;
  bankIfsc: string;
  upiId: string;
  defaultGstRate: number;
  defaultGstType: 'CGST_SGST' | 'IGST' | 'NONE';
  quotationValidity: string;
  standardTerms: string;
  prefixEstimate: string;
  prefixFinalEstimate: string;
  prefixFinalBill: string;
  prefixHardwareInvoice: string;
  prefixReceipt: string;
  prefixPurchase: string;
  prefixPayroll: string;
  inventoryUnits: string[];
  paymentMethods: string[];
  expenseCategories: string[];
  overtimeHourlyMultiplier: number;
  standardMonthlyDays: number;
  projectStages: ProjectStageConfig[];
  spreadsheetIdOverride: string;
  publicAppUrl: string;
}

export const DEFAULT_BUSINESS_SETTINGS: BusinessSettings = {
  businessName: 'UNIQUE ALUMINIUM & INTERIORS',
  brandPrefix: 'Unique',
  brandSuffix: 'ALUMINIUM & INTERIORS',
  sub1: 'BUILDING A LEGACY · uPVC & ALUMINIUM ARCHITECTURAL SYSTEMS',
  sub2: 'SINCE 1996 · BENGALURU',
  address: '# 81/2, Doddabettahalli, Yelahanka Main Road, Vidyaranyapura Post, Bengaluru - 560 097.',
  gstin: '29AANPI8460K1Z1',
  phone: '9448903968',
  email: 'uniquewindows.in@gmail.com',
  logoData: '',
  bankAccName: 'UNIQUE ALUMINIUM & INTERIORS',
  bankBranch: 'ICICI BANK, KALASIPALYA BRANCH',
  bankAddr: 'No 12, MY Towers and Builders Pvt Ltd, AM Road, Kalasipalya, Bangalore - 560002',
  bankAccNo: '313105000705',
  bankIfsc: 'ICIC0003131',
  upiId: '',
  defaultGstRate: 18,
  defaultGstType: 'CGST_SGST',
  quotationValidity: '15 Days',
  standardTerms:
    '1) Payment: 50% advance with order, 40% before delivery, 10% on installation.\n2) Estimate valid for 15 days. Final billing as per actual site measurements.\n3) Plastering, painting & grill work to be completed prior to installation.\n4) All matters subject to Bangalore Jurisdiction only.',
  prefixEstimate: 'E',
  prefixFinalEstimate: 'FE',
  prefixFinalBill: 'B',
  prefixHardwareInvoice: 'INV',
  prefixReceipt: 'RCP',
  prefixPurchase: 'PUR',
  prefixPayroll: 'PAY',
  inventoryUnits: DEFAULT_INVENTORY_UNITS,
  paymentMethods: DEFAULT_PAYMENT_METHODS,
  expenseCategories: EXPENSE_CATEGORIES,
  overtimeHourlyMultiplier: 1.5,
  standardMonthlyDays: 26,
  projectStages: DEFAULT_PROJECT_STAGES,
  spreadsheetIdOverride: '',
  publicAppUrl: '',
};

export type MeasurementUnit = 'mm' | 'in' | 'ft' | 'ft_in';
export type RoundingRule = 'exact' | 'ceil05' | 'ceil1' | 'custom';

/**
 * Converts mm, inches, feet, or feet-and-inches (e.g. `4'6"` or `4 6`) into decimal feet.
 */
export function convertToDecimalFeet(rawValue: string | number, unit: MeasurementUnit): number {
  const s = String(rawValue ?? '').trim();
  if (!s) return 0;

  if (unit === 'ft_in') {
    const clean = s.replace(/[”″"]/g, '').replace(/[’′]/g, "'");
    const m = clean.match(/^(\d+(?:\.\d+)?)\s*(?:'|\s+|ft)\s*(\d+(?:\.\d+)?)?$/i);
    if (m) {
      const ft = parseFloat(m[1]) || 0;
      const inches = parseFloat(m[2] || '0') || 0;
      return ft + inches / 12;
    }
    const num = parseFloat(clean);
    return Number.isFinite(num) && num > 0 ? num : 0;
  }

  const num = parseFloat(s);
  if (!Number.isFinite(num) || num <= 0) return 0;
  if (unit === 'mm') return num / 304.8;
  if (unit === 'in') return num / 12;
  return num;
}

export function applyMeasurementRounding(
  exactFeet: number,
  rule: RoundingRule,
  customFt?: number | string
): number {
  if (exactFeet <= 0) return 0;
  if (rule === 'custom') {
    const c = Number(customFt);
    if (Number.isFinite(c) && c > 0) return Number(c.toFixed(4));
  }
  if (rule === 'exact') return Number(exactFeet.toFixed(4));
  if (rule === 'ceil1') return Math.ceil(exactFeet - 1e-9);
  return Math.ceil(exactFeet * 2 - 1e-9) / 2;
}

export function formatINR(amount: number | string | null | undefined): string {
  const n = Number(amount || 0);
  if (!Number.isFinite(n)) return '₹0.00';
  const sign = n < 0 ? '-' : '';
  return `${sign}₹${Math.abs(n).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDateDDMMYYYY(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const clean = String(isoDate).slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return clean;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

export function todayISO(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
