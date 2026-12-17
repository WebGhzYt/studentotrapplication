from __future__ import annotations

import re
from datetime import date

JAN_AADHAAR_RE = re.compile(r"^\d{10}$")
AADHAAR_RE = re.compile(r"^[2-9]\d{11}$")
PAN_RE = re.compile(r"^[A-Z]{5}\d{4}[A-Z]$")
DL_RE = re.compile(r"^[A-Z]{2}\d{2}[A-Z0-9]{4,13}$")
ID_CARD_RE = re.compile(r"^[A-Z0-9/-]{6,20}$")

NAME_RE = re.compile(r"^[A-Za-z][A-Za-z\s.'-]{1,119}$")
MOBILE_IN_RE = re.compile(r"^[6-9]\d{9}$")
PINCODE_IN_RE = re.compile(r"^[1-9]\d{5}$")
IFSC_RE = re.compile(r"^[A-Z]{4}0[A-Z0-9]{6}$")
BANK_ACCOUNT_RE = re.compile(r"^\d{9,18}$")
PASSWORD_STRONG_RE = re.compile(r"^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,72}$")
CODE_RE = re.compile(r"^[A-Z0-9_-]{2,30}$")


def validate_jan_aadhaar(value: str) -> str:
    clean = re.sub(r"\s+", "", value or "")
    if not JAN_AADHAAR_RE.match(clean):
        raise ValueError("Jan Aadhaar Number must be exactly 10 digits (e.g., 4829102001)")
    return clean


def validate_identity_doc_number(doc_type: str, value: str) -> str:
    dt = (doc_type or "").strip().upper()
    clean = re.sub(r"[\s-]+", "", value or "").upper()
    if dt == "JAN_AADHAAR":
        return validate_jan_aadhaar(clean)
    if dt == "AADHAAR":
        if not AADHAAR_RE.match(clean):
            raise ValueError("Aadhaar Number must be 12 digits and cannot start with 0 or 1")
        return clean
    if dt == "PAN":
        if not PAN_RE.match(clean):
            raise ValueError("PAN must be 10 characters in format ABCDE1234F (5 letters, 4 digits, 1 letter)")
        return clean
    if dt == "DL":
        if not DL_RE.match(clean):
            raise ValueError("Driving License must start with 2-letter state + 2-digit RTO code (e.g., RJ1420230012345)")
        return clean
    if not ID_CARD_RE.match(clean):
        raise ValueError("ID Card Number must be 6 to 20 alphanumeric characters")
    return clean


def validate_person_name(value: str, field_label: str = "Name") -> str:
    clean = " ".join((value or "").split())
    if not NAME_RE.match(clean):
        raise ValueError(f"{field_label} must be 2 to 120 letters (spaces, dots, hyphens allowed)")
    return clean


def validate_dob(dob: date) -> date:
    today = date.today()
    if dob >= today:
        raise ValueError("Date of Birth must be in the past")
    age = today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))
    if age < 13 or age > 65:
        raise ValueError("Candidate age must be between 13 and 65 years")
    return dob


def validate_indian_mobile(value: str) -> str:
    clean = re.sub(r"[\s+-]+", "", value or "")
    if clean.startswith("91") and len(clean) == 12:
        clean = clean[2:]
    if not MOBILE_IN_RE.match(clean):
        raise ValueError("Mobile number must be a valid 10-digit Indian number starting with 6, 7, 8, or 9")
    return clean


def validate_indian_pincode(value: str) -> str:
    clean = re.sub(r"\s+", "", value or "")
    if not PINCODE_IN_RE.match(clean):
        raise ValueError("Pincode must be a valid 6-digit Indian PIN code (cannot start with 0)")
    return clean


def validate_ifsc(value: str) -> str:
    clean = re.sub(r"\s+", "", value or "").upper()
    if not IFSC_RE.match(clean):
        raise ValueError("IFSC Code must be 11 characters: 4 letters + '0' + 6 alphanumeric (e.g., SBIN0001234)")
    return clean


def validate_bank_account(value: str) -> str:
    clean = re.sub(r"[\s-]+", "", value or "")
    if not BANK_ACCOUNT_RE.match(clean):
        raise ValueError("Bank Account Number must be 9 to 18 digits")
    return clean


def validate_strong_password(value: str) -> str:
    if not PASSWORD_STRONG_RE.match(value or ""):
        raise ValueError("Password must be at least 8 characters with 1 uppercase letter, 1 lowercase letter, and 1 digit")
    return value
