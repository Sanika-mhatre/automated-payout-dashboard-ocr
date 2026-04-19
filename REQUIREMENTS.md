# 📌 Automated Payout System - Requirements

## Objective
Build a system to process payout requests using invoice OCR, validation, and fraud detection.

---

## Features Implemented

### 1. Invoice Upload
- Upload invoice (image/PDF)
- Stored using Multer

### 2. OCR Processing
- OCR using Tesseract.js
- Extracts:
  - Invoice Number
  - Customer Name
  - Amount
  - Total Amount

### 3. Document Verification
- Detects PAN and Aadhaar
- Extracts:
  - Document Number
  - Name

### 4. Fraud Detection
- Missing fields check
- Invalid amount check
- Amount mismatch
- Name mismatch (invoice vs document)
- Duplicate invoice detection

### 5. Risk Analysis
- Risk Score calculation
- Risk Levels:
  - LOW
  - MEDIUM
  - HIGH

### 6. Payout Simulation
- SUCCESS / FAILED based on validation

### 7. Database
- MongoDB used
- Stores all records

### 8. Dashboard
- View all records
- Risk visualization
- Fraud highlighting
- Detailed modal view

---

## Tech Stack
- Frontend: React, Bootstrap
- Backend: Node.js, Express
- Database: MongoDB
- OCR: Tesseract.js

---

## Conclusion
System successfully automates invoice processing, fraud detection, and payout simulation.