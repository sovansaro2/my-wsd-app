import { Hono } from 'hono';
import type { HonoBindings } from '../types';
import { getDirectAdminClient, getSupabaseAdmin } from '../lib/supabase';
import { requireAdmin, requireAuth } from '../middleware/auth';

const financialRoutes = new Hono<HonoBindings>();

financialRoutes.get('/seil-periods', async (c) => {
  try {
    const supabaseAdmin = getSupabaseAdmin(c.env);
    const { data, error } = await supabaseAdmin
      .from('seil_periods')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) {
      if (error.message?.includes('fetch failed')) return c.json([]);
      return c.json({ detail: error.message }, 400);
    }
    return c.json(data || []);
  } catch {
    return c.json([]);
  }
});

financialRoutes.post('/seil-periods', requireAuth, requireAdmin, async (c) => {
  const body = await c.req.json();
  const supabaseAdmin = getSupabaseAdmin(c.env);
  let { data, error } = await supabaseAdmin.from('seil_periods').insert([body]).select();
  if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
    const retry = await getDirectAdminClient(c.env).from('seil_periods').insert([body]).select();
    data = retry.data;
    error = retry.error;
  }
  if (error) return c.json({ detail: error.message }, 400);
  if (!data || data.length === 0) {
    return c.json({ detail: 'មានបញ្ហាក្នុងការរក្សាទុកទិន្នន័យ (RLS) សូមពិនិត្យមើល Service Role Key' }, 403);
  }
  return c.json(data[0]);
});

financialRoutes.put('/seil-periods/:id', requireAuth, requireAdmin, async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json();
  const supabaseAdmin = getSupabaseAdmin(c.env);
  let { data, error } = await supabaseAdmin.from('seil_periods').update(body).eq('id', id).select();
  if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
    const retry = await getDirectAdminClient(c.env)
      .from('seil_periods')
      .update(body)
      .eq('id', id)
      .select();
    data = retry.data;
    error = retry.error;
  }
  if (error) return c.json({ detail: error.message }, 400);
  if (!data || data.length === 0) {
    return c.json({ detail: 'មានបញ្ហាក្នុងការរក្សាទុកទិន្នន័យ (RLS) សូមពិនិត្យមើល Service Role Key' }, 403);
  }
  return c.json(data[0]);
});

financialRoutes.delete('/seil-periods/:id', requireAuth, requireAdmin, async (c) => {
  const id = c.req.param('id');
  const supabaseAdmin = getSupabaseAdmin(c.env);

  let { error: recErr } = await supabaseAdmin.from('financial_records').delete().eq('seil_id', id);
  if (recErr && (recErr.code === '42501' || recErr.message?.includes('row-level security'))) {
    const retryRec = await getDirectAdminClient(c.env).from('financial_records').delete().eq('seil_id', id);
    recErr = retryRec.error;
  }
  if (recErr) return c.json({ detail: recErr.message }, 400);

  let { error } = await supabaseAdmin.from('seil_periods').delete().eq('id', id).select();
  if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
    const retry = await getDirectAdminClient(c.env).from('seil_periods').delete().eq('id', id).select();
    error = retry.error;
  }
  if (error) return c.json({ detail: error.message }, 400);
  return c.json({ success: true });
});

financialRoutes.get('/financial-records', async (c) => {
  try {
    const seilId = c.req.query('seil_id');
    const supabaseAdmin = getSupabaseAdmin(c.env);
    let query = supabaseAdmin.from('financial_records').select('*').order('created_at', { ascending: false });
    if (seilId) query = query.eq('seil_id', seilId);
    const { data, error } = await query;
    if (error) {
      if (error.message?.includes('fetch failed')) return c.json([]);
      return c.json({ detail: error.message }, 400);
    }
    return c.json(data || []);
  } catch {
    return c.json([]);
  }
});

financialRoutes.post('/financial-records', requireAuth, requireAdmin, async (c) => {
  const { notify_public, seil_name, ...recordBody } = await c.req.json();
  const supabaseAdmin = getSupabaseAdmin(c.env);
  let { data, error } = await supabaseAdmin.from('financial_records').insert([recordBody]).select();

  if (error && (error.code === '42703' || error.message?.includes('is_high_level'))) {
    delete recordBody.is_high_level;
    const retry = await supabaseAdmin.from('financial_records').insert([recordBody]).select();
    data = retry.data;
    error = retry.error;
  }

  if (error && (error.code === '42501' || error.message?.includes('row-level security policy'))) {
    const retry = await getDirectAdminClient(c.env).from('financial_records').insert([recordBody]).select();
    data = retry.data;
    error = retry.error;
  }

  if (error) return c.json({ detail: error.message }, 400);
  if (!data || data.length === 0) {
    return c.json({ detail: 'មានបញ្ហាក្នុងការរក្សាទុកទិន្នន័យ (RLS) សូមពិនិត្យមើល Service Role Key' }, 403);
  }

  if (notify_public) {
    try {
      const f = data[0];
      await supabaseAdmin.from('app_notifications').insert([
        {
          title: f.type === 'income' ? 'ចំណូលថ្មីត្រូវបានបន្ថែម' : 'ចំណាយថ្មីត្រូវបានបន្ថែម',
          message: `${f.description} (${f.amount.toLocaleString()}៛) ក្នុង ${seil_name || 'បញ្ជីសីល'}`,
          type: f.type,
          target_tab: 'records',
        },
      ]);
    } catch (err) {
      console.error('Failed to insert notification:', err);
    }
  }

  return c.json(data[0]);
});

financialRoutes.put('/financial-records/:id', requireAuth, requireAdmin, async (c) => {
  const id = c.req.param('id');
  const recordBody: Record<string, any> = await c.req.json();
  const supabaseAdmin = getSupabaseAdmin(c.env);

  let { data, error } = await supabaseAdmin
    .from('financial_records')
    .update(recordBody)
    .eq('id', id)
    .select();

  if (error && (error.code === '42703' || error.message?.includes('is_high_level'))) {
    delete recordBody.is_high_level;
    if (Object.keys(recordBody).length === 0) {
      const existing = await supabaseAdmin.from('financial_records').select('*').eq('id', id);
      data = existing.data;
      error = existing.error;
    } else {
      const retry = await supabaseAdmin.from('financial_records').update(recordBody).eq('id', id).select();
      data = retry.data;
      error = retry.error;
    }
  }

  if (error && (error.code === '42501' || error.message?.includes('row-level security policy'))) {
    const retry = await getDirectAdminClient(c.env)
      .from('financial_records')
      .update(recordBody)
      .eq('id', id)
      .select();
    data = retry.data;
    error = retry.error;
  }

  if (error) return c.json({ detail: error.message }, 400);
  if (!data || data.length === 0) {
    return c.json({ detail: 'មានបញ្ហាក្នុងការរក្សាទុកទិន្នន័យ (RLS) សូមពិនិត្យមើល Service Role Key' }, 403);
  }
  return c.json(data[0]);
});

financialRoutes.delete('/financial-records/:id', requireAuth, requireAdmin, async (c) => {
  const id = c.req.param('id');
  const supabaseAdmin = getSupabaseAdmin(c.env);
  let { error } = await supabaseAdmin.from('financial_records').delete().eq('id', id);
  if (error && (error.code === '42501' || error.message?.includes('row-level security policy'))) {
    const retry = await getDirectAdminClient(c.env).from('financial_records').delete().eq('id', id);
    error = retry.error;
  }
  if (error) return c.json({ detail: error.message }, 400);
  return c.json({ success: true });
});

const KHMER_MONTHS_MAP: [string, number][] = [
  ['មករា', 1],
  ['កុម្ភៈ', 2],
  ['មីនា', 3],
  ['មេសា', 4],
  ['ឧសភា', 5],
  ['មិថុនា', 6],
  ['កក្កដា', 7],
  ['សីហា', 8],
  ['កញ្ញា', 9],
  ['តុលា', 10],
  ['វិច្ឆិកា', 11],
  ['ធ្នូ', 12],
];

function resolveFinancialRecordDate(
  f: any,
  seil: any
): { year: number; month: number; quarter: number; dateStr: string } {
  if (f.record_date) {
    const d = new Date(f.record_date);
    if (!isNaN(d.getTime())) {
      const m = d.getMonth() + 1;
      return {
        year: d.getFullYear(),
        month: m,
        quarter: Math.floor((m - 1) / 3) + 1,
        dateStr: f.record_date,
      };
    }
  }

  if (seil?.date_range_text) {
    const text = seil.date_range_text;
    for (const [mName, mNum] of KHMER_MONTHS_MAP) {
      if (text.includes(mName)) {
        const mm = String(mNum).padStart(2, '0');
        return {
          year: 2026,
          month: mNum,
          quarter: Math.floor((mNum - 1) / 3) + 1,
          dateStr: `2026-${mm}-15`,
        };
      }
    }
  }

  if (seil?.created_at) {
    const d = new Date(seil.created_at);
    const m = d.getMonth() + 1;
    return {
      year: d.getFullYear(),
      month: m,
      quarter: Math.floor((m - 1) / 3) + 1,
      dateStr: seil.created_at.split('T')[0],
    };
  }

  const d = new Date(f.created_at || Date.now());
  const m = d.getMonth() + 1;
  return {
    year: d.getFullYear(),
    month: m,
    quarter: Math.floor((m - 1) / 3) + 1,
    dateStr: f.created_at ? f.created_at.split('T')[0] : '2026-01-01',
  };
}

financialRoutes.get('/financial-summary', async (c) => {
  try {
    const supabaseAdmin = getSupabaseAdmin(c.env);
    const [seilsRes, finRes] = await Promise.all([
      supabaseAdmin.from('seil_periods').select('*').order('created_at', { ascending: true }),
      supabaseAdmin.from('financial_records').select('*').order('created_at', { ascending: true }),
    ]);

    const seils = seilsRes.data || [];
    const financials = finRes.data || [];

    const seilMap: Record<string, any> = {};
    seils.forEach((s) => {
      seilMap[s.id] = s;
    });

    const initialStartingBalance = seils.length > 0 ? Number(seils[0].previous_balance) || 0 : 0;

    const enrichedFinancials = financials.map((f) => {
      const s = seilMap[f.seil_id];
      const resolved = resolveFinancialRecordDate(f, s);
      return {
        ...f,
        seil_name: s?.name || 'មិនស្គាល់',
        resolved_year: resolved.year,
        resolved_month: resolved.month,
        resolved_quarter: resolved.quarter,
        resolved_date: resolved.dateStr,
      };
    });

    const yearsSet = new Set<number>();
    enrichedFinancials.forEach((f) => {
      if (f.resolved_year) yearsSet.add(f.resolved_year);
    });

    yearsSet.add(new Date().getFullYear());
    yearsSet.add(2026);
    const availableYears = Array.from(yearsSet).sort((a, b) => b - a);

    const yearQuery = c.req.query('year');
    const quarterQuery = c.req.query('quarter');
    const selectedYear = yearQuery ? parseInt(yearQuery, 10) : availableYears[0];
    const selectedQuarter = quarterQuery || 'all';

    const khmerMonths = [
      'មករា',
      'កុម្ភៈ',
      'មីនា',
      'មេសា',
      'ឧសភា',
      'មិថុនា',
      'កក្កដា',
      'សីហា',
      'កញ្ញា',
      'តុលា',
      'វិច្ឆិកា',
      'ធ្នូ',
    ];

    const detailedSeils = seils.map((s, idx) => {
      const sFins = enrichedFinancials.filter((f) => f.seil_id === s.id);
      const inc = sFins
        .filter((f) => f.type === 'income')
        .reduce((sum, f) => sum + (Number(f.amount) || 0), 0);
      const exp = sFins
        .filter((f) => f.type === 'expense')
        .reduce((sum, f) => sum + (Number(f.amount) || 0), 0);
      const prev = Number(s.previous_balance) || 0;
      const end = prev + inc - exp;

      let monthIdx = 7;
      const text = s.date_range_text || '';
      if (text.includes('ឧសភា')) monthIdx = 4;
      else if (text.includes('មិថុនា')) monthIdx = 5;
      else if (text.includes('កក្កដា')) monthIdx = 6;
      else if (text.includes('សីហា')) {
        if (idx === 10 || text.includes('ដល់')) monthIdx = 8;
        else monthIdx = 7;
      }

      return {
        id: s.id,
        name: s.name,
        date_range_text: s.date_range_text,
        previous_balance: prev,
        income: inc,
        expense: exp,
        net: inc - exp,
        ending_balance: end,
        month_idx: monthIdx,
        month_name: khmerMonths[monthIdx],
        quarter: Math.floor(monthIdx / 3) + 1,
        created_at: s.created_at,
      };
    });

    let rollingBalance = initialStartingBalance;
    const monthlyData = khmerMonths.map((mName, mIdx) => {
      const mSeils = detailedSeils.filter((s) => s.month_idx === mIdx);
      const openBal = rollingBalance;
      let mInc = 0;
      let mExp = 0;

      if (mSeils.length > 0) {
        mInc = mSeils.reduce((sum, s) => sum + s.income, 0);
        mExp = mSeils.reduce((sum, s) => sum + s.expense, 0);
        rollingBalance = mSeils[mSeils.length - 1].ending_balance;
      }

      return {
        month: mIdx + 1,
        month_name: mName,
        opening_balance: openBal,
        income: mInc,
        expense: mExp,
        net: mInc - mExp,
        cumulative_balance: rollingBalance,
      };
    });

    let beginningBalance = initialStartingBalance;
    let endingBalance = initialStartingBalance;
    let periodIncome = 0;
    let periodExpense = 0;
    let incomeCount = 0;
    let expenseCount = 0;
    const filteredRecords: any[] = [];

    if (selectedQuarter === 'all') {
      beginningBalance = initialStartingBalance;
      endingBalance =
        detailedSeils.length > 0 ? detailedSeils[detailedSeils.length - 1].ending_balance : initialStartingBalance;
    } else {
      const qNum = parseInt(selectedQuarter, 10);
      const startMonthIdx = (qNum - 1) * 3;
      const endMonthIdx = startMonthIdx + 2;
      beginningBalance = monthlyData[startMonthIdx].opening_balance;
      endingBalance = monthlyData[endMonthIdx].cumulative_balance;
    }

    enrichedFinancials.forEach((f) => {
      if (f.resolved_year !== selectedYear) return;
      if (selectedQuarter !== 'all' && f.resolved_quarter !== parseInt(selectedQuarter, 10)) return;

      const amt = Number(f.amount) || 0;
      filteredRecords.push(f);

      if (f.type === 'income') {
        periodIncome += amt;
        incomeCount++;
      } else {
        periodExpense += amt;
        expenseCount++;
      }
    });

    const periodNet = periodIncome - periodExpense;
    const carriedAdjustment = endingBalance - (beginningBalance + periodNet);

    const topExpenses = [...filteredRecords]
      .filter((f) => f.type === 'expense')
      .sort((a, b) => Number(b.amount) - Number(a.amount))
      .slice(0, 5);

    const topIncomes = [...filteredRecords]
      .filter((f) => f.type === 'income')
      .sort((a, b) => Number(b.amount) - Number(a.amount))
      .slice(0, 5);

    const filteredSeils =
      selectedQuarter === 'all'
        ? detailedSeils
        : detailedSeils.filter((s) => s.quarter === parseInt(selectedQuarter, 10));

    return c.json({
      selected_year: selectedYear,
      selected_quarter: selectedQuarter,
      available_years: availableYears,
      initial_starting_balance: initialStartingBalance,
      beginning_balance: beginningBalance,
      total_income: periodIncome,
      total_expense: periodExpense,
      period_net: periodNet,
      carried_adjustment: carriedAdjustment,
      net_balance: endingBalance,
      ending_balance: endingBalance,
      income_count: incomeCount,
      expense_count: expenseCount,
      top_expenses: topExpenses,
      top_incomes: topIncomes,
      monthly_data: monthlyData,
      seil_breakdown: filteredSeils.map((s) => ({
        name: s.name,
        range: s.date_range_text,
        previous_balance: s.previous_balance,
        income: s.income,
        expense: s.expense,
        net: s.net,
        ending_balance: s.ending_balance,
      })),
      seil_periods_detailed: detailedSeils,
      total_records_count: filteredRecords.length,
    });
  } catch (error: any) {
    return c.json({ detail: error.message }, 500);
  }
});

export default financialRoutes;
