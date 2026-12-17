import re

from app.services.pdf_receipt import (
    generate_application_form_pdf,
    generate_enrollment_receipt_pdf,
    generate_otr_profile_pdf,
    generate_otr_qr_card_pdf,
)


def test_enrollment_receipt_is_colorful_single_page_with_complete_summary():
    pdf = generate_enrollment_receipt_pdf(
        application_no="APP2027F3BF77C",
        enrollment_no="ENR-27-STREAM-COURSE-0001",
        student_name="James Miller",
        otr_number="OTR-2027-0001",
        course_name="Senior Secondary (SRSEC-12)",
        stream_code="ODE-1",
        gender_label="Male",
        total_fee="1250.00",
        late_fee="250.00",
        fee_window_status="LATE_FEE_WINDOW",
        status="APPROVED",
    )

    assert pdf.startswith(b"%PDF")
    assert len(re.findall(rb"/Type\s*/Page\b", pdf)) == 1
    assert b"Application Receipt" in pdf
    assert b"James Miller" in pdf
    assert b"ENR-27-STREAM-COURSE-0001" in pdf
    assert b"TOTAL FEE PAYABLE" in pdf
    assert b"FOR LEARNING PURPOSES ONLY" in pdf


def test_application_form_pdf_is_single_page_and_uses_masked_identity():
    pdf = generate_application_form_pdf(
        application_no="APP2027F3BF77C",
        student_name="James Miller",
        otr_number="OTR-2027-0001",
        father_name="Alex Miller",
        mother_name="Taylor Miller",
        date_of_birth="2006-07-15",
        gender="Male",
        domicile="OUT_OF_RAJASTHAN",
        masked_identity="XXXX-XXXX-1234",
        course_name="Senior Secondary (SRSEC-12)",
        stream_code="ODE-1",
        academic_year="2027-2028",
        subjects=["ENG — English (THEORY)", "MAT — Mathematics (BOTH)"],
        status="UNDER_REVIEW",
    )

    assert pdf.startswith(b"%PDF")
    assert len(re.findall(rb"/Type\s*/Page\b", pdf)) == 1
    assert b"Student Application Form" in pdf
    assert b"XXXX-XXXX-1234" in pdf
    assert b"FOR LEARNING PURPOSES ONLY" in pdf
    assert b"APPLICATION QR" in pdf


def test_otr_qr_card_contains_identifier_without_extra_personal_data_in_qr():
    pdf = generate_otr_qr_card_pdf(otr_number="OTR-2027-0001", student_name="James Miller")

    assert pdf.startswith(b"%PDF")
    assert len(re.findall(rb"/Type\s*/Page\b", pdf)) == 1
    assert b"OTR Registration Card" in pdf
    assert b"OTR-2027-0001" in pdf
    assert b"OTR identifier only" in pdf


def test_otr_profile_pdf_prints_details_and_identifier_only_qr():
    pdf = generate_otr_profile_pdf(
        otr_number="OTR-2027-0001",
        full_name="James Miller",
        father_name="Alex Miller",
        mother_name="Taylor Miller",
        date_of_birth="2006-07-15",
        gender="Male",
        domicile="Rajasthan",
        category="GENERAL",
        mobile="98XXXX1234",
        identity_type="JAN_AADHAAR",
        masked_identity="XXXXXX1234",
        address="12 Sample Road, Jaipur, Rajasthan, 302001",
        bank_account_holder="James Miller",
        bank_name="Sample Bank",
        bank_ifsc="SBIN0001234",
        masked_bank_account="XXXXXX4321",
        kyc_status="Verified",
    )

    assert pdf.startswith(b"%PDF")
    assert len(re.findall(rb"/Type\s*/Page\b", pdf)) == 1
    assert b"OTR Profile Details" in pdf
    assert b"James Miller" in pdf
    assert b"XXXXXX4321" in pdf
    assert b"OTR NUMBER ONLY" in pdf
