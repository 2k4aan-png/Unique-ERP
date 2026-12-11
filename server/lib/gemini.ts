import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export interface BusinessAdvisorPayload {
  businessName: string;
  periodLabel: string;
  todayDate: string;
  revenue: {
    windowSalesExclGst: number;
    hardwareSalesExclGst: number;
    otherIncome: number;
    totalRevenueExclGst: number;
    monthlySales: number;
    yearlySales: number;
  };
  costsAndProfit: {
    materialPurchases: number;
    employeeWages: number;
    operatingExpenses: number;
    wastageCost: number;
    totalCosts: number;
    netProfit: number;
    netMarginPct: number;
    cashCollected: number;
    supplierPaymentsOut: number;
    netCashFlow: number;
    customerReceivables: number;
    windowReceivables: number;
    hardwareReceivables: number;
    supplierPayables: number;
    workerPayables: number;
  };
  monthlyTrend: Array<{
    month: string;
    windowSales: number;
    hardwareSales: number;
    collections: number;
    totalCosts: number;
    netProfit: number;
  }>;
  todayOperations: {
    presentStaff: number;
    totalStaff: number;
    activeWorkCount: number;
    todayHardwareBills: number;
    todayCollections: number;
    pendingProjectsCount: number;
    topPendingProjects: Array<{
      projectRef: string;
      customerName: string;
      title: string;
      stage: string;
      daysWaiting: number;
      balanceDue: number;
      reason: string;
    }>;
  };
  topOverdueCustomers: Array<{
    name: string;
    balanceDue: number;
    source: string;
  }>;
  expenseCategories: Array<{
    category: string;
    amount: number;
  }>;
  question?: string;
}

export interface BusinessAdvisorResult {
  headline: string;
  healthStatus: 'Strong' | 'Steady' | 'Needs Attention' | 'At Risk';
  summary: string;
  quickAnswer?: string;
  profitLevers: Array<{
    title: string;
    category: 'Revenue Growth' | 'Cash Collection' | 'Cost Control' | 'Operations';
    impact: string;
    why: string;
    nextStep: string;
    targetTab:
      | 'clients-projects'
      | 'hardware-sales'
      | 'suppliers-purchases'
      | 'payroll'
      | 'income-expenses'
      | 'rates';
  }>;
  bottlenecks: Array<{
    projectOrArea: string;
    issue: string;
    fix: string;
  }>;
  generatedAt: string;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Please add it in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function generateBusinessAdvisorInsights(
  payload: BusinessAdvisorPayload
): Promise<BusinessAdvisorResult> {
  const ai = getGeminiClient();

  const systemInstruction = [
    'You are a sharp, practical Chief Financial & Operations Advisor for an Indian uPVC windows, aluminium fabrication, and hardware retail business.',
    'Analyze the live ERP numbers carefully like an executive advisor (similar to Loop.ai): focus strictly on real profit after all costs, cash flow bottlenecks, stalled projects, receivables collection, pricing/margin improvement, and concrete ways to make more money.',
    'Rules:',
    '- Always cite actual INR figures (using ₹) and real project refs / customer names / expense categories from the data provided.',
    '- Be direct, concise, and practical — write like a trusted business partner speaking to the shop owner, never generic textbook fluff.',
    '- Do NOT invent numbers, fake scores, or metrics that are not supported by the input JSON.',
    '- If revenue or cost data is sparse for the selected period, explicitly say what is missing and point to the highest-impact live action (like collecting outstanding dues, following up pending projects, or logging supplier bills/expenses).',
    '- Return 3 to 4 concrete profitLevers and 2 to 3 bottlenecks.',
    '- If the user asked a specific question, answer it directly and thoroughly in quickAnswer using their actual numbers.',
  ].join('\n');

  const prompt = [
    `Business: ${payload.businessName}`,
    `Selected Period: ${payload.periodLabel} (Today: ${payload.todayDate})`,
    payload.question ? `Owner's Direct Question: "${payload.question}"` : 'Provide a full executive health check, profit growth actions, and bottleneck diagnosis.',
    '',
    'LIVE ERP SNAPSHOT (JSON):',
    JSON.stringify(payload, null, 2),
  ].join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          headline: {
            type: Type.STRING,
            description: 'One punchy, data-backed sentence summarizing how the business is performing right now.',
          },
          healthStatus: {
            type: Type.STRING,
            description: 'Must be exactly one of: Strong, Steady, Needs Attention, At Risk',
          },
          summary: {
            type: Type.STRING,
            description: '2 to 3 concise sentences summarizing real profit after costs, cash flow, and operational momentum.',
          },
          quickAnswer: {
            type: Type.STRING,
            description: 'Direct answer to the owner question if one was asked, otherwise empty string.',
          },
          profitLevers: {
            type: Type.ARRAY,
            description: '3 to 4 concrete ways to increase profit or unlock cash right now.',
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING, description: 'Short action title under 10 words.' },
                category: {
                  type: Type.STRING,
                  description: 'One of: Revenue Growth, Cash Collection, Cost Control, Operations',
                },
                impact: {
                  type: Type.STRING,
                  description: 'Estimated financial or operational upside (e.g., "+₹45,000 cash" or "Cut leakage").',
                },
                why: { type: Type.STRING, description: 'One concise sentence grounded in actual numbers.' },
                nextStep: { type: Type.STRING, description: 'One concrete step the owner can take today.' },
                targetTab: {
                  type: Type.STRING,
                  description:
                    'One of: clients-projects, hardware-sales, suppliers-purchases, payroll, income-expenses, rates',
                },
              },
              required: ['title', 'category', 'impact', 'why', 'nextStep', 'targetTab'],
            },
          },
          bottlenecks: {
            type: Type.ARRAY,
            description: '2 to 3 specific pending projects or operational issues slowing down profit or delivery.',
            items: {
              type: Type.OBJECT,
              properties: {
                projectOrArea: { type: Type.STRING, description: 'Specific project ref/customer or business area.' },
                issue: { type: Type.STRING, description: 'Why it is pending or hurting margin.' },
                fix: { type: Type.STRING, description: 'Immediate action to unblock it.' },
              },
              required: ['projectOrArea', 'issue', 'fix'],
            },
          },
        },
        required: ['headline', 'healthStatus', 'summary', 'profitLevers', 'bottlenecks'],
      },
    },
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('AI Advisor returned an empty response. Please try again.');
  }

  const parsed = JSON.parse(rawText) as Omit<BusinessAdvisorResult, 'generatedAt'>;

  const validStatuses = new Set(['Strong', 'Steady', 'Needs Attention', 'At Risk']);
  const validCategories = new Set(['Revenue Growth', 'Cash Collection', 'Cost Control', 'Operations']);
  const validTabs = new Set([
    'clients-projects',
    'hardware-sales',
    'suppliers-purchases',
    'payroll',
    'income-expenses',
    'rates',
  ]);

  return {
    headline: String(parsed.headline || 'Business analysis complete.'),
    healthStatus: (validStatuses.has(parsed.healthStatus)
      ? parsed.healthStatus
      : 'Steady') as BusinessAdvisorResult['healthStatus'],
    summary: String(parsed.summary || ''),
    quickAnswer: parsed.quickAnswer ? String(parsed.quickAnswer).trim() : undefined,
    profitLevers: Array.isArray(parsed.profitLevers)
      ? parsed.profitLevers.slice(0, 4).map((l) => ({
          title: String(l.title || ''),
          category: (validCategories.has(l.category)
            ? l.category
            : 'Revenue Growth') as BusinessAdvisorResult['profitLevers'][number]['category'],
          impact: String(l.impact || ''),
          why: String(l.why || ''),
          nextStep: String(l.nextStep || ''),
          targetTab: (validTabs.has(l.targetTab)
            ? l.targetTab
            : 'clients-projects') as BusinessAdvisorResult['profitLevers'][number]['targetTab'],
        }))
      : [],
    bottlenecks: Array.isArray(parsed.bottlenecks)
      ? parsed.bottlenecks.slice(0, 4).map((b) => ({
          projectOrArea: String(b.projectOrArea || ''),
          issue: String(b.issue || ''),
          fix: String(b.fix || ''),
        }))
      : [],
    generatedAt: new Date().toISOString(),
  };
}
