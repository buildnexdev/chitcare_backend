/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the test employee create.
 */
const loginRes = await fetch('http://localhost:5000/api/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin123' }),
});
const login = await loginRes.json();
const form = new FormData();
form.append(
  'personal',
  JSON.stringify({
    firstName: 'Ravi',
    lastName: 'Kumar',
    phoneNumber: '9999999999',
    emailID: 'ravi@test.com',
    gender: 'Male',
  })
);
form.append(
  'official',
  JSON.stringify({
    companyName: 'buildnexdev chitcare',
    department: 'HR',
    designation: 'Executive',
    employeeStatus: 'Active',
    basicSalary: 20000,
    hra: 5000,
    allowances: 2000,
    pfDeduction: 1800,
    esiDeduction: 0,
    otherDeductions: 0,
    loginUsername: 'ravi.kumar',
    loginEmail: 'ravi@test.com',
  })
);
form.append('education', JSON.stringify([{ highestQualification: 'UG', degreeCourseName: 'BCom' }]));
form.append('experience', JSON.stringify([{ isFresher: true }]));
form.append('kyc', JSON.stringify({ aadhaarNumber: '123456789012', panNumber: 'ABCDE1234F' }));
form.append(
  'documents',
  JSON.stringify([{ documentName: 'Resume / CV', documentType: 'Resume / CV' }])
);

const createRes = await fetch('http://localhost:5000/api/employees', {
  method: 'POST',
  headers: { Authorization: `Bearer ${login.token}` },
  body: form,
});
console.log('create', createRes.status, await createRes.text());

const listRes = await fetch('http://localhost:5000/api/employees', {
  headers: { Authorization: `Bearer ${login.token}` },
});
console.log('list', listRes.status, await listRes.text());
