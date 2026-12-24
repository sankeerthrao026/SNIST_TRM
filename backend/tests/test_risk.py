import pytest
from app.services.risk_service import evaluate_financial_risks

def test_risk_rule_1_over_leverage():
    # Active loan + simulating 2nd loan
    res = evaluate_financial_risks(
        has_active_loan=True,
        simulating_second_loan=True,
        total_income=40000.0,
        total_expenses=20000.0,
        net_cash_flow=20000.0,
    )
    assert not res.isSafe
    assert res.activeCount >= 1
    rule_codes = [r.ruleCode for r in res.detectedRisks]
    assert "RULE_1" in rule_codes

def test_risk_rule_2_negative_cash_flow():
    # Expenses exceed income
    res = evaluate_financial_risks(
        has_active_loan=False,
        simulating_second_loan=False,
        total_income=15000.0,
        total_expenses=32000.0,
        net_cash_flow=-17000.0,
    )
    assert not res.isSafe
    rule_codes = [r.ruleCode for r in res.detectedRisks]
    assert "RULE_2" in rule_codes

def test_risk_rule_3_downward_trend():
    # Drop from 50,000 to 15,000 (70% drop)
    res = evaluate_financial_risks(
        has_active_loan=False,
        simulating_second_loan=False,
        total_income=30000.0,
        total_expenses=15000.0,
        net_cash_flow=15000.0,
        previous_net_cash_flow=50000.0,
    )
    rule_codes = [r.ruleCode for r in res.detectedRisks]
    assert "RULE_3" in rule_codes

def test_risk_all_safe():
    # Healthy standing: no debt conflict, net positive, steady
    res = evaluate_financial_risks(
        has_active_loan=False,
        simulating_second_loan=False,
        total_income=45000.0,
        total_expenses=18000.0,
        net_cash_flow=27000.0,
        previous_net_cash_flow=25000.0,
    )
    assert res.isSafe
    assert len(res.detectedRisks) == 0

def test_risk_rule_3_no_history_does_not_fire():
    res = evaluate_financial_risks(
        has_active_loan=False,
        simulating_second_loan=False,
        total_income=10000.0,
        total_expenses=5000.0,
        net_cash_flow=5000.0,
        previous_net_cash_flow=None,
        current_period_net_cash_flow=5000.0,
    )
    assert res.isSafe
    assert "RULE_3" not in [r.ruleCode for r in res.detectedRisks]

def test_risk_rule_3_anita_demo_single_expense_trigger():
    from app.models.schemas import LogbookEntry
    from app.services.logbook_service import build_initial_demo_entries, logbook_service

    demo_entries = [LogbookEntry(**e) for e in build_initial_demo_entries()]
    curr_net, prev_net = logbook_service.calculate_period_net_cash_flows(demo_entries)
    assert curr_net == 33000.0
    assert prev_net == 30000.0

    # Before expense: safe
    safe_res = evaluate_financial_risks(
        has_active_loan=False,
        simulating_second_loan=False,
        total_income=87700.0,
        total_expenses=24700.0,
        net_cash_flow=63000.0,
        previous_net_cash_flow=prev_net,
        current_period_net_cash_flow=curr_net,
    )
    assert safe_res.isSafe

    # After single ₹15,000 expense: current 30d net drops from 33,000 to 18,000 (< 21,000)
    tripped_res = evaluate_financial_risks(
        has_active_loan=False,
        simulating_second_loan=False,
        total_income=87700.0,
        total_expenses=39700.0,
        net_cash_flow=48000.0,
        previous_net_cash_flow=prev_net,
        current_period_net_cash_flow=curr_net - 15000.0,
    )
    assert not tripped_res.isSafe
    rule_codes = [r.ruleCode for r in tripped_res.detectedRisks]
    assert "RULE_3" in rule_codes
    rule3 = next(r for r in tripped_res.detectedRisks if r.ruleCode == "RULE_3")
    assert rule3.metrics["dropPercentage"] == 40
