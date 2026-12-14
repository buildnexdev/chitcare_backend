/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the test pso create.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const api = 'http://localhost:5000/api';

const loginRes = await fetch(`${api}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin123' }),
});
const loginJson = await loginRes.json();
console.log('login', loginRes.status, loginJson.message);
const token = loginJson?.data?.token;
if (!token) {
  console.error('No token');
  process.exit(1);
}

const pdfPath = path.join(__dirname, 'sample-pso.pdf');
if (!fs.existsSync(pdfPath)) {
  // minimal PDF
  fs.writeFileSync(
    pdfPath,
    Buffer.from(
      '%PDF-1.1\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n',
      'utf8'
    )
  );
}

const form = new FormData();
form.append('psoNumber', `TEST-${Date.now()}`);
form.append('psoDate', '2026-12-09');
form.append('psoValidityDate', '2026-12-23');
form.append('registrarOffice', 'Registrar of Chits - Chennai');
form.append('applicationReferenceNumber', '5252');
form.append('groupId', '1');
form.append('branchId', '1');
form.append('chitValue', '10000');
form.append('numberOfTickets', '12');
form.append('chitDuration', '20');
form.append('numberOfInstallments', '20');
form.append('securityDepositType', 'Fixed Deposit');
form.append('securityDepositAmount', '233');
form.append('securityDepositReferenceNumber', '211');
form.append('remarks', 'RESS');
form.append('psoStatus', 'Approved');
form.append('psoDocument', new Blob([fs.readFileSync(pdfPath)], { type: 'application/pdf' }), 'invoice.pdf');

const createRes = await fetch(`${api}/pso`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}` },
  body: form,
});
const createText = await createRes.text();
console.log('create status', createRes.status);
console.log(createText);

// Also test with broken Content-Type like frontend axios might send
const form2 = new FormData();
form2.append('psoNumber', `TEST-CT-${Date.now()}`);
form2.append('psoDate', '2026-12-09');
form2.append('psoValidityDate', '2026-12-23');
form2.append('registrarOffice', 'Registrar of Chits - Chennai');
form2.append('groupId', '1');
form2.append('branchId', '1');
form2.append('chitValue', '10000');
form2.append('numberOfTickets', '12');
form2.append('chitDuration', '20');
form2.append('numberOfInstallments', '20');
form2.append('psoStatus', 'Approved');

const createRes2 = await fetch(`${api}/pso`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'multipart/form-data',
  },
  body: form2,
});
console.log('create with forced content-type', createRes2.status, await createRes2.text());
