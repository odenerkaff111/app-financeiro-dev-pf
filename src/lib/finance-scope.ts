/** Explicit PF data boundary. PJ routes use their own authenticated endpoint. */
export const PERSONAL_TABLES:Record<string,string>={
 pf_accounts:'pf_personal_accounts_v1',pf_transactions:'pf_personal_transactions_v1',
 pf_recurring_templates:'pf_personal_recurring_v1',pf_debts:'pf_personal_debts_v1',
 pf_card_statement_dashboard:'pf_personal_card_statements_v1',pf_debt_progress:'pf_personal_debt_progress_v1',
 pf_debt_positions:'pf_personal_debt_positions_v1',pf_unlinked_debt_obligations:'pf_personal_unlinked_debts_v1',
 pf_obligations_v2:'pf_personal_obligations_v1',pf_investment_positions:'pf_personal_investments_v1',
 pf_cost_of_living_monthly:'pf_personal_living_cost_v1',
};
export const personalTable=(table:string)=>PERSONAL_TABLES[table]??table;
