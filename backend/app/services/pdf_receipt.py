from __future__ import annotations

import io

from reportlab.lib.colors import Color, HexColor, white
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import simpleSplit
from reportlab.graphics import renderPDF
from reportlab.graphics.barcode.qr import QrCodeWidget
from reportlab.graphics.shapes import Drawing
from reportlab.pdfgen import canvas


NAVY = HexColor("#142D4E")
BLUE = HexColor("#285A91")
TEAL = HexColor("#20A89A")
GOLD = HexColor("#F2B84B")
INK = HexColor("#20334B")
MUTED = HexColor("#64748B")
PALE = HexColor("#F4F7FB")
BORDER = HexColor("#DCE5EF")


def _wrapped_lines(value: str, width: float, font_size: float = 10) -> list[str]:
    return simpleSplit(value, "Helvetica-Bold", font_size, width)


def _draw_info_card(
    c: canvas.Canvas,
    *,
    x: float,
    y: float,
    width: float,
    height: float,
    label: str,
    value: str,
    accent: Color,
) -> None:
    c.setFillColor(white)
    c.setStrokeColor(BORDER)
    c.roundRect(x, y, width, height, 9, fill=1, stroke=1)
    c.setFillColor(accent)
    c.roundRect(x, y, 4, height, 2, fill=1, stroke=0)

    c.setFillColor(MUTED)
    c.setFont("Helvetica-Bold", 7.5)
    c.drawString(x + 13, y + height - 16, label.upper())

    font_size = 10
    lines = _wrapped_lines(value, width - 26, font_size)
    while len(lines) > 3 and font_size > 8:
        font_size -= 0.5
        lines = _wrapped_lines(value, width - 26, font_size)
    c.setFillColor(INK)
    c.setFont("Helvetica-Bold", font_size)
    text_y = y + height - 34
    for line in lines:
        c.drawString(x + 13, text_y, line)
        text_y -= font_size + 2


def _draw_qr_code(c: canvas.Canvas, value: str, *, x: float, y: float, size: float) -> None:
    qr = QrCodeWidget(value)
    left, bottom, right, top = qr.getBounds()
    qr_width = right - left
    qr_height = top - bottom
    drawing = Drawing(qr_width, qr_height)
    drawing.add(qr)

    c.saveState()
    c.setFillColor(white)
    c.setStrokeColor(BORDER)
    c.roundRect(x - 4, y - 4, size + 8, size + 8, 4, fill=1, stroke=1)
    c.translate(x, y)
    c.scale(size / qr_width, size / qr_height)
    renderPDF.draw(drawing, c, 0, 0)
    c.restoreState()


def generate_otr_qr_card_pdf(*, otr_number: str, student_name: str) -> bytes:
    """Generate an OTR identifier card with no personal data encoded in its QR."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4, pageCompression=0)
    width, height = A4
    margin = 42

    c.setFillColor(NAVY)
    c.rect(0, height - 132, width, 132, fill=1, stroke=0)
    c.setFillColor(TEAL)
    c.rect(0, height - 138, width, 6, fill=1, stroke=0)
    c.setFillColor(GOLD)
    c.setFont("Helvetica-Bold", 8)
    c.drawString(margin, height - 32, "AI FORWARD  |  STUDENT OTR & MULTI-STREAM PORTAL")
    c.setFillColor(white)
    c.setFont("Helvetica-Bold", 22)
    c.drawString(margin, height - 68, "OTR Registration Card")
    c.setFillColor(HexColor("#E5EDF6"))
    c.setFont("Helvetica-Bold", 7.5)
    c.drawString(margin, height - 112, "FOR LEARNING PURPOSES ONLY — AI Forward Software Engineer - Rohit Jain")

    card_y = height - 410
    c.setFillColor(PALE)
    c.setStrokeColor(BORDER)
    c.roundRect(margin, card_y, width - 2 * margin, 220, 14, fill=1, stroke=1)
    c.setFillColor(MUTED)
    c.setFont("Helvetica-Bold", 9)
    c.drawString(margin + 24, card_y + 174, "STUDENT")
    c.setFillColor(INK)
    c.setFont("Helvetica-Bold", 18)
    c.drawString(margin + 24, card_y + 148, student_name[:54])
    c.setFillColor(MUTED)
    c.setFont("Helvetica-Bold", 9)
    c.drawString(margin + 24, card_y + 105, "ONE-TIME REGISTRATION NUMBER")
    c.setFillColor(BLUE)
    c.setFont("Helvetica-Bold", 16)
    c.drawString(margin + 24, card_y + 78, otr_number[:32])
    _draw_qr_code(c, f"OTR:{otr_number}", x=width - margin - 116, y=card_y + 52, size=92)
    c.setFillColor(MUTED)
    c.setFont("Helvetica", 7)
    c.drawCentredString(width - margin - 70, card_y + 38, "OTR identifier only")

    c.setFillColor(MUTED)
    c.setFont("Helvetica", 8)
    c.drawString(margin, 52, "Scan the QR code to read the OTR number. It does not contain personal details.")
    c.setFont("Helvetica-Bold", 7.5)
    c.drawRightString(width - margin, 38, "AI Forward Software Engineer - Rohit Jain")
    c.save()
    return buf.getvalue()


def generate_otr_profile_pdf(
    *,
    otr_number: str,
    full_name: str,
    father_name: str,
    mother_name: str,
    date_of_birth: str,
    gender: str,
    domicile: str,
    category: str,
    mobile: str,
    identity_type: str,
    masked_identity: str,
    address: str,
    bank_account_holder: str,
    bank_name: str,
    bank_ifsc: str,
    masked_bank_account: str,
    kyc_status: str,
) -> bytes:
    """Generate a printable OTR details sheet with an identifier-only QR code."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4, pageCompression=0)
    width, height = A4
    margin = 38
    gap = 10
    card_width = (width - 2 * margin - gap) / 2

    c.setFillColor(NAVY)
    c.rect(0, height - 134, width, 134, fill=1, stroke=0)
    c.setFillColor(TEAL)
    c.rect(0, height - 140, width, 6, fill=1, stroke=0)
    c.setFillColor(GOLD)
    c.setFont("Helvetica-Bold", 8)
    c.drawString(margin, height - 30, "AI FORWARD  |  STUDENT OTR & MULTI-STREAM PORTAL")
    c.setFillColor(white)
    c.setFont("Helvetica-Bold", 19)
    c.drawString(margin, height - 64, "OTR Profile Details")
    c.setFillColor(HexColor("#D8E6F4"))
    c.setFont("Helvetica", 8)
    c.drawString(margin, height - 84, f"Registration number: {otr_number}")
    c.setFont("Helvetica-Bold", 7.5)
    c.drawString(margin, height - 112, "FOR LEARNING PURPOSES ONLY — AI Forward Software Engineer - Rohit Jain")
    _draw_qr_code(c, f"OTR:{otr_number}", x=width - margin - 78, y=height - 110, size=68)
    c.setFillColor(HexColor("#D8E6F4"))
    c.setFont("Helvetica-Bold", 6)
    c.drawCentredString(width - margin - 39, height - 119, "OTR NUMBER ONLY")

    details = [
        ("OTR Number", otr_number, BLUE),
        ("Full Name", full_name, TEAL),
        ("Father's Name", father_name, TEAL),
        ("Mother's Name", mother_name, BLUE),
        ("Date of Birth", date_of_birth, BLUE),
        ("Gender", gender, TEAL),
        ("Domicile", domicile, TEAL),
        ("Category", category, BLUE),
        ("Mobile", mobile, BLUE),
        ("Identity Document", " ".join(part for part in (identity_type, masked_identity) if part), TEAL),
        ("Address", address, TEAL),
        ("KYC Status", kyc_status, BLUE),
        ("Bank Account Holder", bank_account_holder, BLUE),
        ("Bank Name", bank_name, TEAL),
        ("IFSC", bank_ifsc, TEAL),
        ("Bank Account", masked_bank_account, BLUE),
    ]

    y = height - 160
    for index in range(0, len(details), 2):
        left, right = details[index : index + 2]
        row_height = 76 if left[0] == "Address" or right[0] == "Address" else 58
        _draw_info_card(
            c,
            x=margin,
            y=y - row_height,
            width=card_width,
            height=row_height,
            label=left[0],
            value=left[1] or "—",
            accent=left[2],
        )
        _draw_info_card(
            c,
            x=margin + card_width + gap,
            y=y - row_height,
            width=card_width,
            height=row_height,
            label=right[0],
            value=right[1] or "—",
            accent=right[2],
        )
        y -= row_height + 8

    c.setStrokeColor(BORDER)
    c.line(margin, 52, width - margin, 52)
    c.setFillColor(MUTED)
    c.setFont("Helvetica", 7.5)
    c.drawString(margin, 38, "QR contains the OTR number only; it does not encode personal details.")
    c.linkURL("https://rohitjain-resume.vercel.app/", (margin, 30, width - margin, 48), relative=0)
    c.setFont("Helvetica-Bold", 7.5)
    c.drawRightString(width - margin, 20, "AI Forward Software Engineer - Rohit Jain")
    c.save()
    return buf.getvalue()


def generate_enrollment_receipt_pdf(
    *,
    application_no: str,
    enrollment_no: str | None,
    student_name: str,
    otr_number: str,
    course_name: str,
    stream_code: str,
    gender_label: str,
    total_fee: str,
    late_fee: str = "0.00",
    fee_window_status: str = "NORMAL_WINDOW",
    status: str,
) -> bytes:
    """Generate a colorful, single-page application receipt."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4, pageCompression=0)
    width, height = A4
    margin = 38
    gap = 11
    card_width = (width - 2 * margin - gap) / 2

    header_height = 152
    c.setFillColor(NAVY)
    c.rect(0, height - header_height, width, header_height, fill=1, stroke=0)
    c.setFillColor(BLUE)
    c.circle(width - 28, height - 32, 82, fill=1, stroke=0)
    c.setFillColor(TEAL)
    c.circle(width - 16, height - 117, 47, fill=1, stroke=0)
    c.setFillColor(GOLD)
    c.rect(0, height - header_height, width, 6, fill=1, stroke=0)

    c.setFillColor(GOLD)
    c.setFont("Helvetica-Bold", 8)
    c.drawString(margin, height - 31, "AI FORWARD  |  STUDENT OTR & MULTI-STREAM PORTAL")
    c.setFillColor(white)
    c.setFont("Helvetica-Bold", 20)
    c.drawString(margin, height - 67, "Application Receipt")
    c.setFillColor(HexColor("#D8E6F4"))
    c.setFont("Helvetica", 9)
    c.drawString(margin, height - 86, "Official submission and enrollment summary")

    status_text = status.replace("_", " ").upper()
    status_width = min(180, max(86, c.stringWidth(status_text, "Helvetica-Bold", 8) + 22))
    c.setFillColor(TEAL if status.upper() == "APPROVED" else GOLD)
    c.roundRect(width - margin - status_width, height - 119, status_width, 24, 12, fill=1, stroke=0)
    c.setFillColor(NAVY)
    c.setFont("Helvetica-Bold", 8)
    c.drawCentredString(width - margin - status_width / 2, height - 110, status_text)
    c.setFillColor(HexColor("#E5EDF6"))
    c.setFont("Helvetica-Bold", 7.5)
    c.drawString(margin, height - 128, "FOR LEARNING PURPOSES ONLY — AI Forward Software Engineer - Rohit Jain")

    rows = [
        (
            ("Application Number", application_no, BLUE),
            ("Enrollment Number", enrollment_no or "Pending operator approval", TEAL),
        ),
        (
            ("Student Name", student_name, TEAL),
            ("OTR Number", otr_number, BLUE),
        ),
        (
            ("Course", course_name, BLUE),
            ("Stream", stream_code, TEAL),
        ),
        (
            ("Gender", gender_label, TEAL),
            ("Application Status", status.replace("_", " ").title(), BLUE),
        ),
        (
            ("Fee Window", fee_window_status.replace("_", " ").title(), BLUE),
            ("Late Fee Applied", f"INR {late_fee}", TEAL),
        ),
    ]

    y = height - header_height - 24
    for left, right in rows:
        left_lines = _wrapped_lines(left[1], card_width - 26)
        right_lines = _wrapped_lines(right[1], card_width - 26)
        row_height = max(60, 36 + 12 * max(len(left_lines), len(right_lines)))
        _draw_info_card(
            c,
            x=margin,
            y=y - row_height,
            width=card_width,
            height=row_height,
            label=left[0],
            value=left[1],
            accent=left[2],
        )
        _draw_info_card(
            c,
            x=margin + card_width + gap,
            y=y - row_height,
            width=card_width,
            height=row_height,
            label=right[0],
            value=right[1],
            accent=right[2],
        )
        y -= row_height + 10

    total_height = 76
    total_y = y - total_height
    c.setFillColor(NAVY)
    c.roundRect(margin, total_y, width - 2 * margin, total_height, 12, fill=1, stroke=0)
    c.setFillColor(GOLD)
    c.roundRect(margin, total_y, 6, total_height, 3, fill=1, stroke=0)
    c.setFillColor(HexColor("#D8E6F4"))
    c.setFont("Helvetica-Bold", 8)
    c.drawString(margin + 20, total_y + 49, "TOTAL FEE PAYABLE")
    c.setFillColor(white)
    c.setFont("Helvetica-Bold", 22)
    c.drawString(margin + 20, total_y + 18, f"INR {total_fee}")
    c.setFillColor(HexColor("#D8E6F4"))
    c.setFont("Helvetica", 8)
    c.drawRightString(width - margin - 18, total_y + 25, "Keep this receipt for your records")

    c.setStrokeColor(BORDER)
    c.line(margin, 52, width - margin, 52)
    c.setFillColor(MUTED)
    c.setFont("Helvetica-Bold", 7.5)
    c.drawString(margin, 38, "FOR LEARNING PURPOSES ONLY")
    c.setFont("Helvetica", 7.5)
    c.drawRightString(width - margin, 38, "AI Forward Software Engineer - Rohit Jain")

    c.showPage()
    c.save()
    return buf.getvalue()


def generate_application_form_pdf(
    *,
    application_no: str,
    student_name: str,
    otr_number: str,
    father_name: str,
    mother_name: str,
    date_of_birth: str,
    gender: str,
    domicile: str,
    masked_identity: str,
    course_name: str,
    stream_code: str,
    academic_year: str,
    subjects: list[str],
    status: str,
) -> bytes:
    """Generate a downloadable application-form copy without raw identity or bank numbers."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4, pageCompression=0)
    width, height = A4
    margin = 42

    c.setFillColor(NAVY)
    c.rect(0, height - 126, width, 126, fill=1, stroke=0)
    c.setFillColor(TEAL)
    c.rect(0, height - 132, width, 6, fill=1, stroke=0)
    c.setFillColor(GOLD)
    c.setFont("Helvetica-Bold", 8)
    c.drawString(margin, height - 30, "AI FORWARD  |  STUDENT OTR & MULTI-STREAM PORTAL")
    c.setFillColor(white)
    c.setFont("Helvetica-Bold", 21)
    c.drawString(margin, height - 66, "Student Application Form")
    c.setFillColor(HexColor("#D8E6F4"))
    c.setFont("Helvetica", 9)
    c.drawString(margin, height - 86, f"Application {application_no}  |  {academic_year}")
    c.setFillColor(HexColor("#E5EDF6"))
    c.setFont("Helvetica-Bold", 7.5)
    c.drawString(margin, height - 112, "FOR LEARNING PURPOSES ONLY — AI Forward Software Engineer - Rohit Jain")
    _draw_qr_code(c, f"APPLICATION:{application_no}", x=width - margin - 60, y=height - 94, size=48)
    c.setFillColor(HexColor("#D8E6F4"))
    c.setFont("Helvetica-Bold", 6)
    c.drawCentredString(width - margin - 36, height - 103, "APPLICATION QR")

    def section(title: str, y: float) -> float:
        c.setFillColor(BLUE)
        c.roundRect(margin, y - 22, width - 2 * margin, 22, 5, fill=1, stroke=0)
        c.setFillColor(white)
        c.setFont("Helvetica-Bold", 9)
        c.drawString(margin + 10, y - 15, title.upper())
        return y - 38

    def pair(label: str, value: str, x: float, y: float) -> None:
        c.setFillColor(MUTED)
        c.setFont("Helvetica-Bold", 7.5)
        c.drawString(x, y, label.upper())
        c.setFillColor(INK)
        c.setFont("Helvetica-Bold", 10)
        c.drawString(x, y - 15, (value or "—")[:72])

    y = section("Application details", height - 157)
    pair("Application No.", application_no, margin + 6, y)
    pair("Course", course_name, width / 2 + 5, y)
    y -= 48
    pair("Stream", stream_code, margin + 6, y)
    pair("Academic Year", academic_year, width / 2 + 5, y)
    y -= 48
    pair("Application Status", status.replace("_", " "), margin + 6, y)
    pair("OTR Number", otr_number, width / 2 + 5, y)

    y -= 50
    y = section("Student information", y)
    pair("Student Name", student_name, margin + 6, y)
    pair("Date of Birth", date_of_birth, width / 2 + 5, y)
    y -= 48
    pair("Father's Name", father_name, margin + 6, y)
    pair("Mother's Name", mother_name, width / 2 + 5, y)
    y -= 48
    pair("Gender", gender, margin + 6, y)
    pair("Domicile", domicile.replace("_", " "), width / 2 + 5, y)
    y -= 48
    pair("Identity Document", masked_identity, margin + 6, y)

    y -= 50
    y = section("Selected subjects", y)
    c.setFillColor(INK)
    c.setFont("Helvetica", 9)
    if subjects:
        for index, subject in enumerate(subjects, start=1):
            c.drawString(margin + 10, y - (index - 1) * 16, f"{index}. {subject[:84]}")
    else:
        c.drawString(margin + 10, y, "No subject information is available.")

    c.setStrokeColor(BORDER)
    c.line(margin, 52, width - margin, 52)
    c.setFillColor(MUTED)
    c.setFont("Helvetica", 7)
    c.drawString(margin, 39, "Generated from the submitted application record. Contact the institution for corrections.")
    c.setFillColor(TEAL)
    c.setFont("Helvetica-Bold", 7.5)
    c.drawRightString(width - margin, 39, "AI Forward Software Engineer - Rohit Jain")
    c.save()
    return buf.getvalue()
