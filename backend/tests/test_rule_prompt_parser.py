import pytest

from app.services.rules_engine import compile_admin_rule_prompt


def test_age_prompt_compiles_to_bounded_age_window():
    assert compile_admin_rule_prompt("DOB_AGE_WINDOW", "Candidate age must be between 15 and 60 years.") == {
        "min_age": 15,
        "max_age": 60,
    }


def test_seeded_age_rule_sentence_can_be_previewed_and_updated():
    assert compile_admin_rule_prompt(
        "DOB_AGE_WINDOW",
        "Candidate Date of Birth must be in the past and age must fall within configured min_age (13) and max_age (65) years.",
    ) == {"min_age": 13, "max_age": 65}


def test_bank_prompt_compiles_account_and_default_ifsc_length():
    assert compile_admin_rule_prompt("BANK_IFSC_ACCOUNT_RULE", "Account number 10 to 16 digits.") == {
        "ifsc_length": 11,
        "account_min_digits": 10,
        "account_max_digits": 16,
    }


def test_bank_prompt_accepts_plain_sentence_form():
    assert compile_admin_rule_prompt(
        "BANK_IFSC_ACCOUNT_RULE",
        "Bank account number must be 10 to 16 digits.",
    ) == {
        "ifsc_length": 11,
        "account_min_digits": 10,
        "account_max_digits": 16,
    }


def test_fee_rule_prompt_cannot_override_immutable_fee_policy():
    with pytest.raises(ValueError, match="Fee exemptions"):
        compile_admin_rule_prompt("FEMALE_RJ_EXEMPT_RULE", "Make Rajasthan female fees non-zero.")
