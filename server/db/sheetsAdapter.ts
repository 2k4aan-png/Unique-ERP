import { google, sheets_v4 } from 'googleapis';
import { GoogleAuth, JWT } from 'google-auth-library';
import crypto from 'crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  SHEET_HEADERS,
  SHEET_NAMES,
  SheetName,
  DEFAULT_BUSINESS_SETTINGS,
  BusinessSettings,
} from '../../shared/types.js';

export type RowRecord = Record<string, string>;

export interface DatabaseStatus {
  mode: 'google_sheets' | 'sandbox_memory';
  connected: boolean;
  authMethod: 'service_account' | 'adc' | 'none';
  spreadsheetIdConfigured: boolean;
  spreadsheetIdPreview: string;
  serviceAccountEmail: string;
  projectId: string;
  spreadsheetTitle?: string;
  existingTabs: string[];
  missingTabs: SheetName[];
  headerIssues: Array<{ sheet: SheetName; missingHeaders: string[] }>;
  lastCheckedAt: string;
  error?: string;
}

/**
 * Modular DatabaseAdapter interface so the ERP can migrate from Google Sheets
 * to PostgreSQL later without rebuilding routes or the frontend.
 */
export interface DatabaseAdapter {
  getAll(sheet: SheetName): Promise<RowRecord[]>;
  getMany<T extends SheetName>(sheets: readonly T[], options?: { forceRefresh?: boolean }): Promise<Record<T, RowRecord[]>>;
  getById(sheet: SheetName, id: string): Promise<RowRecord | null>;
  insert(sheet: SheetName, row: RowRecord): Promise<RowRecord>;
  insertMany(sheet: SheetName, rows: RowRecord[]): Promise<RowRecord[]>;
  updateById(sheet: SheetName, id: string, patch: Partial<RowRecord>): Promise<RowRecord | null>;
  deleteById(sheet: SheetName, id: string): Promise<boolean>;
  nextSequence(seqKey: string, defaultPrefix: string, padding?: number): Promise<string>;
  getStatus(forceTest?: boolean): Promise<DatabaseStatus>;
  initializeSchema(): Promise<{ createdTabs: string[]; updatedHeaders: string[]; status: DatabaseStatus }>;
  setRuntimeSpreadsheetId(sheetId: string): void;
  exportFullBackup(): Promise<Record<SheetName, RowRecord[]>>;
  withLock<T>(fn: () => Promise<T>): Promise<T>;
}

const MAX_RETRIES = 4;
const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);
const CACHE_TTL_MS = IS_SERVERLESS ? 3_000 : 8_000;

function isMissingRangeError(err: unknown): boolean {
  const e = err as { code?: number; status?: number; response?: { status?: number }; message?: string };
  const code = e?.code || e?.status || e?.response?.status;
  const msg = String(e?.message || '');
  return code === 400 && /Unable to parse range|not found|does not exist/i.test(msg);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableGoogleError(err: unknown): boolean {
  const e = err as { code?: number; status?: number; response?: { status?: number }; message?: string };
  const code = e?.code || e?.status || e?.response?.status;
  if (code === 429 || code === 500 || code === 502 || code === 503 || code === 504) return true;
  if (typeof e?.message === 'string' && /quota|rate limit|ECONNRESET|ETIMEDOUT/i.test(e.message)) return true;
  return false;
}

async function withRetry<T>(operation: () => Promise<T>, label: string): Promise<T> {
  let attempt = 0;
  let lastErr: unknown;
  while (attempt < MAX_RETRIES) {
    try {
      return await operation();
    } catch (err) {
      lastErr = err;
      attempt++;
      if (!isRetryableGoogleError(err) || attempt >= MAX_RETRIES) {
        throw err;
      }
      const delay = Math.min(4000, 350 * Math.pow(2, attempt - 1) + Math.random() * 150);
      console.warn(`[SheetsAdapter] Retrying ${label} (attempt ${attempt}/${MAX_RETRIES}) in ${Math.round(delay)}ms`);
      await sleep(delay);
    }
  }
  throw lastErr;
}

function columnIndexToLetter(colIndex: number): string {
  let letter = '';
  let n = colIndex;
  while (n > 0) {
    const rem = (n - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    n = Math.floor((n - 1) / 26);
  }
  return letter;
}

function rowArrayToRecord(headers: string[], values: string[]): RowRecord {
  const rec: RowRecord = {};
  headers.forEach((h, i) => {
    rec[h] = values[i] !== undefined && values[i] !== null ? String(values[i]) : '';
  });
  return rec;
}

function recordToRowArray(headers: string[], rec: RowRecord): string[] {
  return headers.map((h) => (rec[h] !== undefined && rec[h] !== null ? String(rec[h]) : ''));
}

function stripOuterQuotes(raw: string): string {
  let s = raw.trim();
  // Remove trailing comma if copied directly from a JSON key-value line
  if (s.endsWith(',') && !s.startsWith('{')) {
    s = s.slice(0, -1).trim();
  }
  while (
    s.length >= 2 &&
    ((s.startsWith('"') && s.endsWith('"')) ||
      (s.startsWith("'") && s.endsWith("'")) ||
      (s.startsWith('`') && s.endsWith('`')))
  ) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

function extractSpreadsheetId(raw: string): string {
  const s = stripOuterQuotes(raw);
  if (!s || /^your[-_]?spreadsheet[-_]?id$/i.test(s) || /^MY_/i.test(s)) return '';
  const urlMatch = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) return urlMatch[1];
  return s;
}

function tryValidatePem(pem: string): boolean {
  try {
    crypto.createPrivateKey({ key: pem, format: 'pem' });
    return true;
  } catch {
    return false;
  }
}

function rebuildPemWithHeaders(headerLabel: string, rawBody: string): string {
  const cleanB64 = rawBody
    .replace(/\\+r|\\+n/g, '')
    .replace(/[^A-Za-z0-9+/=]/g, '');
  const lines = cleanB64.match(/.{1,64}/g) || [];
  return `-----BEGIN ${headerLabel}-----\n${lines.join('\n')}\n-----END ${headerLabel}-----\n`;
}

function normalizeAndValidatePrivateKey(rawInput: string): {
  pem: string | null;
  extractedEmail?: string;
  error?: string;
} {
  let raw = rawInput.trim();
  if (!raw) return { pem: null };

  const unquotedPreview = stripOuterQuotes(raw);
  if (!unquotedPreview || /^your[-_]?private[-_]?key$/i.test(unquotedPreview) || /^MY_/i.test(unquotedPreview)) {
    return {
      pem: null,
      error: 'GOOGLE_PRIVATE_KEY is still set to a placeholder value. Paste the real private_key from your Google Service Account JSON.',
    };
  }

  let extractedEmail: string | undefined;

  // Case 1: Entire Service Account JSON pasted into GOOGLE_PRIVATE_KEY
  if (unquotedPreview.startsWith('{')) {
    try {
      const parsed = JSON.parse(unquotedPreview) as { private_key?: string; client_email?: string };
      if (parsed.private_key) {
        raw = String(parsed.private_key);
        if (parsed.client_email) extractedEmail = String(parsed.client_email).trim();
      }
    } catch {
      // Fall through to PEM normalization
    }
  }

  // Case 2: JSON-encoded string (e.g., copied with quotes: "-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n")
  let candidate = raw.trim();
  if (candidate.endsWith(',')) candidate = candidate.slice(0, -1).trim();
  if (candidate.startsWith('"') && candidate.endsWith('"')) {
    try {
      const parsedStr = JSON.parse(candidate);
      if (typeof parsedStr === 'string') candidate = parsedStr;
    } catch {
      candidate = stripOuterQuotes(candidate);
    }
  } else {
    candidate = stripOuterQuotes(candidate);
  }

  // Case 3: Base64-encoded PEM (e.g., starts with LS0tLS1CRUdJTi)
  if (/^LS0tLS1CRUdJTi/i.test(candidate.replace(/\s+/g, ''))) {
    try {
      const decoded = Buffer.from(candidate.replace(/\s+/g, ''), 'base64').toString('utf8');
      if (decoded.includes('BEGIN')) candidate = decoded;
    } catch {
      // ignore
    }
  }

  // Normalize single- or double-escaped newlines & CRLF
  candidate = candidate
    .replace(/\\\\r\\\\n/g, '\n')
    .replace(/\\\\n/g, '\n')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  // Direct OpenSSL check
  if (tryValidatePem(candidate)) {
    return { pem: candidate.endsWith('\n') ? candidate : `${candidate}\n`, extractedEmail };
  }

  // Case 4: Has BEGIN/END markers but whitespace/line-breaks were flattened or mangled
  const pemMatch = candidate.match(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/);
  if (pemMatch) {
    const rebuilt = rebuildPemWithHeaders(pemMatch[1], pemMatch[2]);
    if (tryValidatePem(rebuilt)) {
      return { pem: rebuilt, extractedEmail };
    }
  }

  // Case 5: Raw PKCS#8 base64 without PEM headers
  const stripped = candidate.replace(/\s+/g, '');
  if (stripped.length > 200 && /^[A-Za-z0-9+/=]+$/.test(stripped)) {
    for (const label of ['PRIVATE KEY', 'RSA PRIVATE KEY']) {
      const rebuilt = rebuildPemWithHeaders(label, stripped);
      if (tryValidatePem(rebuilt)) {
        return { pem: rebuilt, extractedEmail };
      }
    }
  }

  return {
    pem: null,
    error:
      'GOOGLE_PRIVATE_KEY could not be decoded by OpenSSL. Copy the complete private_key value (from -----BEGIN PRIVATE KEY----- to -----END PRIVATE KEY-----) from your Google Service Account JSON.',
  };
}

export class GoogleSheetsDatabase implements DatabaseAdapter {
  private runtimeSheetId: string = '';
  private sheetsClient: sheets_v4.Sheets | null = null;
  private authMethod: 'service_account' | 'adc' | 'none' = 'none';
  private authError: string | null = null;
  private resolvedEmail: string = '';
  private cache = new Map<SheetName, { rows: RowRecord[]; fetchedAt: number }>();
  private inFlightReads = new Map<SheetName, Promise<RowRecord[]>>();
  private sandboxStore = new Map<SheetName, RowRecord[]>();
  private writeQueue: Promise<unknown> = Promise.resolve();
  private schemaReady = false;
  private schemaInitPromise: Promise<void> | null = null;
  private tabNumericIds = new Map<string, number>();
  private freshReadStore = new AsyncLocalStorage<boolean>();

  runWithFreshReads<T>(fn: () => T): T {
    return this.freshReadStore.run(true, fn);
  }

  private isFreshRead(): boolean {
    return this.freshReadStore.getStore() === true;
  }

  constructor() {
    for (const sheet of SHEET_NAMES) {
      this.sandboxStore.set(sheet, []);
    }
    this.seedMinimalSettingsInMemory();
    this.initAuth();
  }

  private seedMinimalSettingsInMemory() {
    const now = new Date().toISOString();
    this.sandboxStore.set('Settings', [
      {
        id: 'set_business_config',
        key: 'business_settings',
        value: JSON.stringify(DEFAULT_BUSINESS_SETTINGS),
        category: 'business',
        updated_at: now,
        updated_by: 'system',
      },
    ]);
    this.sandboxStore.set('Sequence_Counters', [
      { id: 'seq_E', seq_key: 'E', prefix: 'E', current_value: '0', padding: '4', updated_at: now },
      { id: 'seq_FE', seq_key: 'FE', prefix: 'FE', current_value: '0', padding: '4', updated_at: now },
      { id: 'seq_B', seq_key: 'B', prefix: 'B', current_value: '0', padding: '4', updated_at: now },
      { id: 'seq_INV', seq_key: 'INV', prefix: 'INV', current_value: '0', padding: '4', updated_at: now },
      { id: 'seq_ENQ', seq_key: 'ENQ', prefix: 'ENQ', current_value: '0', padding: '4', updated_at: now },
      { id: 'seq_PRJ', seq_key: 'PRJ', prefix: 'PRJ', current_value: '0', padding: '4', updated_at: now },
      { id: 'seq_RCP', seq_key: 'RCP', prefix: 'RCP', current_value: '0', padding: '4', updated_at: now },
      { id: 'seq_PUR', seq_key: 'PUR', prefix: 'PUR', current_value: '0', padding: '4', updated_at: now },
      { id: 'seq_PAY', seq_key: 'PAY', prefix: 'PAY', current_value: '0', padding: '4', updated_at: now },
      { id: 'seq_ISS', seq_key: 'ISS', prefix: 'ISS', current_value: '0', padding: '4', updated_at: now },
      { id: 'seq_EMP', seq_key: 'EMP', prefix: 'EMP', current_value: '0', padding: '3', updated_at: now },
    ]);
  }

  private getSpreadsheetId(): string {
    return extractSpreadsheetId(this.runtimeSheetId || process.env.GOOGLE_SHEET_ID || '');
  }

  setRuntimeSpreadsheetId(sheetId: string): void {
    this.runtimeSheetId = extractSpreadsheetId(sheetId);
    this.cache.clear();
    this.schemaReady = false;
    this.schemaInitPromise = null;
    this.initAuth();
  }

  private initAuth(): void {
    this.authError = null;
    const rawEmail = stripOuterQuotes(process.env.GOOGLE_CLIENT_EMAIL || '');
    const email = /^your[-_]?service[-_]?account/i.test(rawEmail) ? '' : rawEmail;
    const rawKey = (process.env.GOOGLE_PRIVATE_KEY || '').trim();
    const sheetId = this.getSpreadsheetId();
    this.resolvedEmail = email;

    if (!sheetId) {
      this.sheetsClient = null;
      this.authMethod = 'none';
      return;
    }

    if (rawKey) {
      const keyResult = normalizeAndValidatePrivateKey(rawKey);
      const effectiveEmail = email || keyResult.extractedEmail || '';
      this.resolvedEmail = effectiveEmail;

      if (!keyResult.pem) {
        this.sheetsClient = null;
        this.authMethod = 'none';
        this.authError = keyResult.error || 'Invalid GOOGLE_PRIVATE_KEY.';
        console.warn(`[SheetsAdapter] ${this.authError}`);
        return;
      }

      if (!effectiveEmail) {
        this.sheetsClient = null;
        this.authMethod = 'none';
        this.authError = 'Missing GOOGLE_CLIENT_EMAIL for the provided GOOGLE_PRIVATE_KEY.';
        return;
      }

      const auth = new JWT({
        email: effectiveEmail,
        key: keyResult.pem,
        scopes: ['https://www.googleapis.com/auth/spreadsheets'],
      });
      this.sheetsClient = google.sheets({ version: 'v4', auth });
      this.authMethod = 'service_account';
      return;
    }

    // Production Cloud Run support via Application Default Credentials (ADC)
    const rawProjectId = stripOuterQuotes(process.env.GOOGLE_PROJECT_ID || '');
    const hasRealProject = Boolean(rawProjectId && !/^your[-_]?project[-_]?id$/i.test(rawProjectId));
    if (process.env.K_SERVICE || process.env.GOOGLE_APPLICATION_CREDENTIALS || hasRealProject) {
      try {
        const auth = new GoogleAuth({
          scopes: ['https://www.googleapis.com/auth/spreadsheets'],
        });
        this.sheetsClient = google.sheets({ version: 'v4', auth });
        this.authMethod = 'adc';
        return;
      } catch {
        this.sheetsClient = null;
        this.authMethod = 'none';
      }
    }

    this.sheetsClient = null;
    this.authMethod = 'none';
  }

  public isGoogleSheetsActive(): boolean {
    return Boolean(this.sheetsClient && this.getSpreadsheetId());
  }

  /**
   * Serializes write/financial operations to protect Google Sheets against concurrent clobbering.
   */
  public withLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(fn, fn);
    this.writeQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private invalidateCache(sheet?: SheetName) {
    if (sheet) this.cache.delete(sheet);
    else this.cache.clear();
  }

  async getStatus(forceTest = false): Promise<DatabaseStatus> {
    const sheetId = this.getSpreadsheetId();
    const email = this.resolvedEmail || stripOuterQuotes(process.env.GOOGLE_CLIENT_EMAIL || '');
    const projectId = stripOuterQuotes(process.env.GOOGLE_PROJECT_ID || '');
    const checkedAt = new Date().toISOString();

    if (!sheetId || !this.sheetsClient) {
      const missingCreds: string[] = [];
      if (!sheetId) missingCreds.push('GOOGLE_SHEET_ID');
      if (!email && this.authMethod !== 'adc') missingCreds.push('GOOGLE_CLIENT_EMAIL');
      if (!process.env.GOOGLE_PRIVATE_KEY && this.authMethod !== 'adc') missingCreds.push('GOOGLE_PRIVATE_KEY');

      return {
        mode: 'sandbox_memory',
        connected: false,
        authMethod: this.authMethod,
        spreadsheetIdConfigured: Boolean(sheetId),
        spreadsheetIdPreview: sheetId ? `${sheetId.slice(0, 6)}...${sheetId.slice(-4)}` : 'Not set',
        serviceAccountEmail: email || 'Not configured',
        projectId: projectId || 'Not configured',
        existingTabs: [...SHEET_NAMES],
        missingTabs: [],
        headerIssues: [],
        lastCheckedAt: checkedAt,
        error:
          this.authError ||
          (missingCreds.length
            ? `Missing environment variables: ${missingCreds.join(', ')}. Running in temporary server memory mode until Google Sheets credentials are configured.`
            : 'Google Sheets client not initialized.'),
      };
    }

    try {
      const meta = await withRetry(
        () =>
          this.sheetsClient!.spreadsheets.get({
            spreadsheetId: sheetId,
            fields: 'properties.title,sheets.properties.title',
          }),
        'spreadsheets.get'
      );

      const existingTabs = (meta.data.sheets || [])
        .map((s) => s.properties?.title || '')
        .filter(Boolean);

      const missingTabs = SHEET_NAMES.filter((name) => !existingTabs.includes(name));
      const headerIssues: Array<{ sheet: SheetName; missingHeaders: string[] }> = [];

      const presentExpected = SHEET_NAMES.filter((name) => existingTabs.includes(name));
      if (presentExpected.length > 0 && (forceTest || !this.schemaReady)) {
        const ranges = presentExpected.map((name) => `'${name}'!1:1`);
        const headerResp = await withRetry(
          () =>
            this.sheetsClient!.spreadsheets.values.batchGet({
              spreadsheetId: sheetId,
              ranges,
            }),
          'batchGet headers'
        );

        (headerResp.data.valueRanges || []).forEach((vr, idx) => {
          const sheetName = presentExpected[idx];
          const actual = (vr.values?.[0] || []).map((v) => String(v).trim());
          const required = SHEET_HEADERS[sheetName];
          const missingHeaders = required.filter((h) => !actual.includes(h));
          if (missingHeaders.length > 0) {
            headerIssues.push({ sheet: sheetName, missingHeaders });
          }
        });
      }

      if (missingTabs.length === 0 && headerIssues.length === 0) {
        this.schemaReady = true;
      }

      return {
        mode: 'google_sheets',
        connected: true,
        authMethod: this.authMethod,
        spreadsheetIdConfigured: true,
        spreadsheetIdPreview: `${sheetId.slice(0, 6)}...${sheetId.slice(-4)}`,
        serviceAccountEmail: email || 'Cloud Run ADC',
        projectId: projectId || 'ADC / Default',
        spreadsheetTitle: meta.data.properties?.title || 'Google Spreadsheet',
        existingTabs,
        missingTabs,
        headerIssues,
        lastCheckedAt: checkedAt,
      };
    } catch (err: unknown) {
      const e = err as { message?: string; response?: { data?: { error?: { message?: string } } } };
      const detail = e?.response?.data?.error?.message || e?.message || 'Unable to connect to Google Sheets API.';
      return {
        mode: 'google_sheets',
        connected: false,
        authMethod: this.authMethod,
        spreadsheetIdConfigured: Boolean(sheetId),
        spreadsheetIdPreview: sheetId ? `${sheetId.slice(0, 6)}...${sheetId.slice(-4)}` : 'Not set',
        serviceAccountEmail: email || 'Not configured',
        projectId: projectId || 'Not configured',
        existingTabs: [],
        missingTabs: [...SHEET_NAMES],
        headerIssues: [],
        lastCheckedAt: checkedAt,
        error: `Google Sheets connection failed: ${detail}. Verify the spreadsheet is shared with the service account email as Editor.`,
      };
    }
  }

  private async initializeSchemaUnsafe(): Promise<{
    createdTabs: string[];
    updatedHeaders: string[];
    status: DatabaseStatus;
  }> {
    const statusBefore = await this.getStatus(true);
    if (statusBefore.mode === 'sandbox_memory') {
      return { createdTabs: [], updatedHeaders: [], status: statusBefore };
    }
    if (!statusBefore.connected) {
      throw new Error(statusBefore.error || 'Cannot initialize schema without a valid Google Sheets connection.');
    }

    const sheetId = this.getSpreadsheetId();
    const createdTabs: string[] = [];
    const updatedHeaders: string[] = [];

    if (statusBefore.missingTabs.length > 0) {
      await withRetry(
        () =>
          this.sheetsClient!.spreadsheets.batchUpdate({
            spreadsheetId: sheetId,
            requestBody: {
              requests: statusBefore.missingTabs.map((title) => ({
                addSheet: { properties: { title } },
              })),
            },
          }),
        'batchUpdate addSheet'
      );
      createdTabs.push(...statusBefore.missingTabs);
    }

    const sheetsNeedingHeaders = new Set<SheetName>([
      ...statusBefore.missingTabs,
      ...statusBefore.headerIssues.map((h) => h.sheet),
    ]);

    if (sheetsNeedingHeaders.size > 0) {
      const data = Array.from(sheetsNeedingHeaders).map((sheetName) => {
        const headers = SHEET_HEADERS[sheetName];
        const lastCol = columnIndexToLetter(headers.length);
        updatedHeaders.push(sheetName);
        return {
          range: `'${sheetName}'!A1:${lastCol}1`,
          values: [headers],
        };
      });

      await withRetry(
        () =>
          this.sheetsClient!.spreadsheets.values.batchUpdate({
            spreadsheetId: sheetId,
            requestBody: {
              valueInputOption: 'RAW',
              data,
            },
          }),
        'values.batchUpdate headers'
      );
    }

    this.cache.clear();
    this.schemaReady = true;
    const statusAfter = await this.getStatus(true);
    return { createdTabs, updatedHeaders, status: statusAfter };
  }

  private async ensureSchemaReady(): Promise<void> {
    if (this.schemaReady || !this.isGoogleSheetsActive()) return;
    if (!this.schemaInitPromise) {
      this.schemaInitPromise = this.initializeSchemaUnsafe()
        .then(() => undefined)
        .finally(() => {
          this.schemaInitPromise = null;
        });
    }
    await this.schemaInitPromise;
  }

  async initializeSchema(): Promise<{ createdTabs: string[]; updatedHeaders: string[]; status: DatabaseStatus }> {
    return this.withLock(() => this.initializeSchemaUnsafe());
  }

  async getMany<T extends SheetName>(
    sheets: readonly T[],
    options?: { forceRefresh?: boolean }
  ): Promise<Record<T, RowRecord[]>> {
    const out = {} as Record<T, RowRecord[]>;
    if (!this.isGoogleSheetsActive()) {
      for (const sheet of sheets) {
        out[sheet] = (this.sandboxStore.get(sheet) || []).map((r) => ({ ...r }));
      }
      return out;
    }

    const now = Date.now();
    const forceRefresh = Boolean(options?.forceRefresh) || this.isFreshRead();
    const missing: T[] = [];

    for (const sheet of sheets) {
      if (!forceRefresh) {
        const cached = this.cache.get(sheet);
        if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
          out[sheet] = cached.rows.map((r) => ({ ...r }));
          continue;
        }
      }
      if (!missing.includes(sheet)) missing.push(sheet);
    }

    if (missing.length === 0) return out;

    const sheetId = this.getSpreadsheetId();
    const ranges = missing.map((sheet) => {
      const lastCol = columnIndexToLetter(SHEET_HEADERS[sheet].length);
      return `'${sheet}'!A2:${lastCol}`;
    });

    const fetchBatch = async () =>
      withRetry(
        () =>
          this.sheetsClient!.spreadsheets.values.batchGet({
            spreadsheetId: sheetId,
            ranges,
          }),
        `getMany(${missing.length})`
      );

    let resp;
    try {
      resp = await fetchBatch();
      this.schemaReady = true;
    } catch (err) {
      if (!this.schemaReady && isMissingRangeError(err)) {
        await this.ensureSchemaReady();
        resp = await fetchBatch();
      } else {
        throw err;
      }
    }

    const fetchedAt = Date.now();
    const valueRanges = resp.data.valueRanges || [];
    missing.forEach((sheet, idx) => {
      const headers = SHEET_HEADERS[sheet];
      const values = valueRanges[idx]?.values || [];
      const rows = values
        .filter((row) => row.some((cell) => String(cell ?? '').trim() !== ''))
        .map((row) => rowArrayToRecord(headers, row.map((v) => String(v ?? ''))));
      this.cache.set(sheet, { rows, fetchedAt });
      out[sheet] = rows.map((r) => ({ ...r }));
    });

    return out;
  }

  async getAll(sheet: SheetName): Promise<RowRecord[]> {
    if (!this.isGoogleSheetsActive()) {
      return (this.sandboxStore.get(sheet) || []).map((r) => ({ ...r }));
    }

    const forceFresh = this.isFreshRead();
    if (!forceFresh) {
      const cached = this.cache.get(sheet);
      if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
        return cached.rows.map((r) => ({ ...r }));
      }

      const pending = this.inFlightReads.get(sheet);
      if (pending) {
        const rows = await pending;
        return rows.map((r) => ({ ...r }));
      }
    }

    const sheetId = this.getSpreadsheetId();
    const headers = SHEET_HEADERS[sheet];
    const lastCol = columnIndexToLetter(headers.length);

    const readPromise = (async () => {
      const fetchSingle = () =>
        withRetry(
          () =>
            this.sheetsClient!.spreadsheets.values.get({
              spreadsheetId: sheetId,
              range: `'${sheet}'!A2:${lastCol}`,
            }),
          `getAll:${sheet}`
        );

      try {
        let resp;
        try {
          resp = await fetchSingle();
          this.schemaReady = true;
        } catch (err) {
          if (!this.schemaReady && isMissingRangeError(err)) {
            await this.ensureSchemaReady();
            resp = await fetchSingle();
          } else {
            throw err;
          }
        }

        const values = resp.data.values || [];
        const rows = values
          .filter((row) => row.some((cell) => String(cell ?? '').trim() !== ''))
          .map((row) => rowArrayToRecord(headers, row.map((v) => String(v ?? ''))));

        this.cache.set(sheet, { rows, fetchedAt: Date.now() });
        return rows;
      } catch (err) {
        console.error(`[SheetsAdapter] Failed reading ${sheet}, falling back to cached/empty`, err);
        throw err;
      } finally {
        this.inFlightReads.delete(sheet);
      }
    })();

    this.inFlightReads.set(sheet, readPromise);
    const rows = await readPromise;
    return rows.map((r) => ({ ...r }));
  }

  async getById(sheet: SheetName, id: string): Promise<RowRecord | null> {
    const all = await this.getAll(sheet);
    return all.find((r) => r.id === id) || null;
  }

  async insert(sheet: SheetName, row: RowRecord): Promise<RowRecord> {
    return this.insertMany(sheet, [row]).then((res) => res[0]);
  }

  async insertMany(sheet: SheetName, rows: RowRecord[]): Promise<RowRecord[]> {
    if (rows.length === 0) return [];
    const headers = SHEET_HEADERS[sheet];
    const normalized = rows.map((r) => {
      const out: RowRecord = {};
      for (const h of headers) {
        out[h] = r[h] !== undefined && r[h] !== null ? String(r[h]) : '';
      }
      if (!out.id) out.id = crypto.randomUUID();
      return out;
    });

    if (!this.isGoogleSheetsActive()) {
      const existing = this.sandboxStore.get(sheet) || [];
      existing.push(...normalized);
      this.sandboxStore.set(sheet, existing);
      return normalized.map((r) => ({ ...r }));
    }

    const sheetId = this.getSpreadsheetId();
    const lastCol = columnIndexToLetter(headers.length);
    const values = normalized.map((r) => recordToRowArray(headers, r));

    const appendRows = () =>
      withRetry(
        () =>
          this.sheetsClient!.spreadsheets.values.append({
            spreadsheetId: sheetId,
            range: `'${sheet}'!A:${lastCol}`,
            valueInputOption: 'RAW',
            insertDataOption: 'INSERT_ROWS',
            requestBody: { values },
          }),
        `insertMany:${sheet}`
      );

    try {
      await appendRows();
      this.schemaReady = true;
    } catch (err) {
      if (!this.schemaReady && isMissingRangeError(err)) {
        await this.ensureSchemaReady();
        await appendRows();
      } else {
        throw err;
      }
    }

    this.invalidateCache(sheet);
    return normalized.map((r) => ({ ...r }));
  }

  async updateById(sheet: SheetName, id: string, patch: Partial<RowRecord>): Promise<RowRecord | null> {
    const headers = SHEET_HEADERS[sheet];

    if (!this.isGoogleSheetsActive()) {
      const list = this.sandboxStore.get(sheet) || [];
      const idx = list.findIndex((r) => r.id === id);
      if (idx === -1) return null;
      const updated: RowRecord = { ...list[idx] };
      for (const h of headers) {
        if (patch[h] !== undefined) {
          updated[h] = String(patch[h]);
        }
      }
      list[idx] = updated;
      return { ...updated };
    }

    // Bypass cache to get exact row index before update
    this.invalidateCache(sheet);
    const sheetId = this.getSpreadsheetId();
    const lastCol = columnIndexToLetter(headers.length);
    const fetchRows = () =>
      withRetry(
        () =>
          this.sheetsClient!.spreadsheets.values.get({
            spreadsheetId: sheetId,
            range: `'${sheet}'!A2:${lastCol}`,
          }),
        `updateLookup:${sheet}`
      );

    let resp;
    try {
      resp = await fetchRows();
      this.schemaReady = true;
    } catch (err) {
      if (!this.schemaReady && isMissingRangeError(err)) {
        await this.ensureSchemaReady();
        resp = await fetchRows();
      } else {
        throw err;
      }
    }

    const rows = resp.data.values || [];
    const foundIdx = rows.findIndex((r) => String(r[0] ?? '') === id);
    if (foundIdx === -1) return null;

    const current = rowArrayToRecord(headers, rows[foundIdx].map((v) => String(v ?? '')));
    const updated: RowRecord = { ...current };
    for (const h of headers) {
      if (patch[h] !== undefined) {
        updated[h] = String(patch[h]);
      }
    }

    const sheetRowNumber = foundIdx + 2;
    const updatedRowArr = recordToRowArray(headers, updated);
    await withRetry(
      () =>
        this.sheetsClient!.spreadsheets.values.update({
          spreadsheetId: sheetId,
          range: `'${sheet}'!A${sheetRowNumber}:${lastCol}${sheetRowNumber}`,
          valueInputOption: 'RAW',
          requestBody: { values: [updatedRowArr] },
        }),
      `updateRow:${sheet}:${sheetRowNumber}`
    );

    // Immediately populate cache with the freshly updated rows so same-instance reads are instant & accurate
    const freshRecords = rows
      .map((row, idx) => (idx === foundIdx ? updated : rowArrayToRecord(headers, row.map((v) => String(v ?? '')))))
      .filter((rec) => Object.values(rec).some((v) => String(v ?? '').trim() !== ''));
    this.cache.set(sheet, { rows: freshRecords, fetchedAt: Date.now() });
    return { ...updated };
  }

  async deleteById(sheet: SheetName, id: string): Promise<boolean> {
    if (!this.isGoogleSheetsActive()) {
      const list = this.sandboxStore.get(sheet) || [];
      const idx = list.findIndex((r) => r.id === id);
      if (idx === -1) return false;
      list.splice(idx, 1);
      return true;
    }

    this.invalidateCache(sheet);
    const spreadsheetId = this.getSpreadsheetId();

    let numericTabId = this.tabNumericIds.get(sheet);
    if (numericTabId === undefined) {
      const meta = await withRetry(
        () =>
          this.sheetsClient!.spreadsheets.get({
            spreadsheetId,
            fields: 'sheets.properties(sheetId,title)',
          }),
        `getSheetGid:${sheet}`
      );
      for (const s of meta.data.sheets || []) {
        if (s.properties?.title && typeof s.properties.sheetId === 'number') {
          this.tabNumericIds.set(s.properties.title, s.properties.sheetId);
        }
      }
      numericTabId = this.tabNumericIds.get(sheet);
    }
    if (numericTabId === undefined) return false;

    const colResp = await withRetry(
      () =>
        this.sheetsClient!.spreadsheets.values.get({
          spreadsheetId,
          range: `'${sheet}'!A2:A`,
        }),
      `deleteLookup:${sheet}`
    );
    const rows = colResp.data.values || [];
    const foundIdx = rows.findIndex((r) => String(r[0] ?? '') === id);
    if (foundIdx === -1) return false;

    const startIndex = foundIdx + 1; // row 1 (header) is 0; row 2 is 1
    await withRetry(
      () =>
        this.sheetsClient!.spreadsheets.batchUpdate({
          spreadsheetId,
          requestBody: {
            requests: [
              {
                deleteDimension: {
                  range: {
                    sheetId: numericTabId,
                    dimension: 'ROWS',
                    startIndex,
                    endIndex: startIndex + 1,
                  },
                },
              },
            ],
          },
        }),
      `deleteRow:${sheet}:${startIndex + 1}`
    );

    this.invalidateCache(sheet);
    return true;
  }

  async nextSequence(seqKey: string, defaultPrefix: string, padding = 4): Promise<string> {
    const all = await this.getAll('Sequence_Counters');
    const now = new Date().toISOString();
    const existing = all.find((r) => r.seq_key === seqKey);
    if (!existing) {
      const created: RowRecord = {
        id: `seq_${seqKey}`,
        seq_key: seqKey,
        prefix: defaultPrefix,
        current_value: '1',
        padding: String(padding),
        updated_at: now,
      };
      await this.insert('Sequence_Counters', created);
      return `${defaultPrefix}-${String(1).padStart(padding, '0')}`;
    }

    const nextNum = (parseInt(existing.current_value || '0', 10) || 0) + 1;
    const pref = existing.prefix || defaultPrefix;
    const pad = parseInt(existing.padding || String(padding), 10) || padding;
    await this.updateById('Sequence_Counters', existing.id, {
      current_value: String(nextNum),
      updated_at: now,
    });
    return `${pref}-${String(nextNum).padStart(pad, '0')}`;
  }

  async getBusinessSettings(): Promise<BusinessSettings> {
    const rows = await this.getAll('Settings');
    const cfg = rows.find((r) => r.key === 'business_settings');
    if (!cfg || !cfg.value) return { ...DEFAULT_BUSINESS_SETTINGS };
    try {
      return { ...DEFAULT_BUSINESS_SETTINGS, ...JSON.parse(cfg.value) };
    } catch {
      return { ...DEFAULT_BUSINESS_SETTINGS };
    }
  }

  async saveBusinessSettings(settings: BusinessSettings, updatedBy: string): Promise<BusinessSettings> {
    const rows = await this.getAll('Settings');
    const existing = rows.find((r) => r.key === 'business_settings');
    const now = new Date().toISOString();
    const value = JSON.stringify(settings);
    if (existing) {
      await this.updateById('Settings', existing.id, { value, updated_at: now, updated_by: updatedBy });
    } else {
      await this.insert('Settings', {
        id: 'set_business_config',
        key: 'business_settings',
        value,
        category: 'business',
        updated_at: now,
        updated_by: updatedBy,
      });
    }
    return settings;
  }

  async writeAudit(params: {
    actorId: string;
    actorName: string;
    actorRole: string;
    action: string;
    entityType: string;
    entityId: string;
    summary: string;
    details?: unknown;
    status?: string;
  }): Promise<void> {
    try {
      await this.insert('Audit_Log', {
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        actor_id: params.actorId,
        actor_name: params.actorName,
        actor_role: params.actorRole,
        action: params.action,
        entity_type: params.entityType,
        entity_id: params.entityId,
        summary: params.summary,
        details_json: params.details ? JSON.stringify(params.details) : '',
        status: params.status || 'SUCCESS',
      });
    } catch (err) {
      console.error('[Audit_Log] Failed writing audit entry:', err);
    }
  }

  async exportFullBackup(): Promise<Record<SheetName, RowRecord[]>> {
    const all = await this.getMany(SHEET_NAMES, { forceRefresh: true });
    const out = {} as Record<SheetName, RowRecord[]>;
    for (const sheet of SHEET_NAMES) {
      const rows = all[sheet] || [];
      // Redact password hashes from Settings during backup exports
      if (sheet === 'Settings') {
        out[sheet] = rows.filter((r) => !r.key.startsWith('erp_user:'));
      } else {
        out[sheet] = rows;
      }
    }
    return out;
  }
}

export const db = new GoogleSheetsDatabase();
