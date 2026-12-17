export const VALIDATION_PATTERNS = {
  janAadhaar: /^\d{10}$/,
  aadhaar: /^[2-9]\d{11}$/,
  pan: /^[A-Z]{5}\d{4}[A-Z]$/,
  dl: /^[A-Z]{2}\d{2}[A-Z0-9]{4,13}$/,
  idCard: /^[A-Z0-9/-]{6,20}$/,
  personName: /^[A-Za-z][A-Za-z\s.'-]{1,119}$/,
  mobileIn: /^[6-9]\d{9}$/,
  pincodeIn: /^[1-9]\d{5}$/,
  ifsc: /^[A-Z]{4}0[A-Z0-9]{6}$/,
  bankAccount: /^\d{9,18}$/,
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  strongPassword: /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,72}$/,
};

export function validateJanAadhaarInput(val: string): string | null {
  const clean = (val || '').replace(/\s+/g, '');
  if (!clean) return 'Jan Aadhaar Number is required (10 अंकों का नंबर दर्ज करें).';
  if (!VALIDATION_PATTERNS.janAadhaar.test(clean)) {
    return 'Jan Aadhaar Number must be exactly 10 digits (e.g., 4829102001).';
  }
  return null;
}

export function validateIdNumberByType(docType: string, val: string, hasMaskedSaved = false): string | null {
  const clean = (val || '').replace(/[\s-]+/g, '').toUpperCase();
  if (!clean) {
    return hasMaskedSaved ? null : 'ID Number is required.';
  }
  if (docType === 'JAN_AADHAAR') return validateJanAadhaarInput(clean);
  if (docType === 'AADHAAR' && !VALIDATION_PATTERNS.aadhaar.test(clean)) {
    return 'Aadhaar must be 12 digits and cannot start with 0 or 1.';
  }
  if (docType === 'PAN' && !VALIDATION_PATTERNS.pan.test(clean)) {
    return 'PAN must be 10 characters like ABCDE1234F.';
  }
  if (docType === 'DL' && !VALIDATION_PATTERNS.dl.test(clean)) {
    return 'Driving License must start with State+RTO code (e.g., RJ1420230012345).';
  }
  if (docType === 'ID_CARD' && !VALIDATION_PATTERNS.idCard.test(clean)) {
    return 'ID Card Number must be 6 to 20 letters/numbers.';
  }
  return null;
}

export function validateOtrFormClient(
  form: any,
  isRajasthanState: boolean,
  validationRules: any[] = []
): Record<string, string> {
  const errors: Record<string, string> = {};
  const activeRule = (code: string) =>
    validationRules.find((r) => r.rule_code === code && r.is_enabled !== false)?.config_json || {};
  const dobCfg = activeRule('DOB_AGE_WINDOW');
  const minAge = Number(dobCfg.min_age ?? 13);
  const maxAge = Number(dobCfg.max_age ?? 65);
  const addrCfg = activeRule('ADDRESS_PINCODE_RULE');
  const minAddrLen = Number(addrCfg.min_address_length ?? 5);

  if (!form.photo_storage_key) {
    errors['photo'] = 'Your Photo is required (अपना फोटो लगाएं).';
  }

  const name = (form.full_name || '').trim();
  if (!VALIDATION_PATTERNS.personName.test(name)) {
    errors['full_name'] = 'Full Name must be 2 to 120 letters only.';
  }

  if (form.father_name && !VALIDATION_PATTERNS.personName.test(form.father_name.trim())) {
    errors['father_name'] = "Father's Name must contain letters only (2-120 chars).";
  }

  if (form.mother_name && !VALIDATION_PATTERNS.personName.test(form.mother_name.trim())) {
    errors['mother_name'] = "Mother's Name must contain letters only (2-120 chars).";
  }

  if (!form.dob) {
    errors['dob'] = 'Date of Birth is required.';
  } else {
    const dob = new Date(form.dob);
    const today = new Date();
    let age = today.getFullYear() - dob.getFullYear();
    const m = today.getMonth() - dob.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) age--;
    if (isNaN(age) || age < minAge || age > maxAge) {
      errors['dob'] = `Age must be between ${minAge} and ${maxAge} years.`;
    }
  }

  if (form.mobile && !VALIDATION_PATTERNS.mobileIn.test(String(form.mobile).trim())) {
    errors['mobile'] = 'Mobile must be 10 digits starting with 6, 7, 8, or 9.';
  }

  if (form.domicile_type === 'RAJASTHAN') {
    const jaErr = validateJanAadhaarInput(form.jan_aadhaar_id);
    if (jaErr) errors['jan_aadhaar_id'] = jaErr;
  } else if (form.id_doc_number) {
    const idErr = validateIdNumberByType(form.id_doc_type, form.id_doc_number, !!form.id_doc_number_masked);
    if (idErr) errors['id_doc_number'] = idErr;
  }

  if (!form.address_line1 || form.address_line1.trim().length < minAddrLen) {
    errors['address_line1'] = `Address must be at least ${minAddrLen} characters.`;
  }

  if (isRajasthanState) {
    if (!form.district_id) {
      errors['district_id'] = 'Please select your Rajasthan District.';
    }
  } else if (!form.district_name_other || form.district_name_other.trim().length < 2) {
    errors['district_name_other'] = 'Please enter your District name.';
  }

  if (!VALIDATION_PATTERNS.pincodeIn.test(String(form.pincode || '').trim())) {
    errors['pincode'] = 'Pin Code must be 6 digits (cannot start with 0).';
  }

  if (form.bank_ifsc && !VALIDATION_PATTERNS.ifsc.test(String(form.bank_ifsc).trim().toUpperCase())) {
    errors['bank_ifsc'] = 'IFSC must be 11 characters (e.g., SBIN0001234).';
  }

  if (form.bank_account_number && !VALIDATION_PATTERNS.bankAccount.test(String(form.bank_account_number).trim())) {
    errors['bank_account_number'] = 'Bank Account Number must be 9 to 18 digits.';
  }

  return errors;
}
