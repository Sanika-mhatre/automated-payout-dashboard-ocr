# 💰 Automated Payout Dashboard (OCR Based)

## 🚀 Overview
This project is an OCR-based Automated Payout Dashboard that processes invoices and verification documents, validates extracted data, detects fraud using risk scoring, and generates a final decision as APPROVED, REVIEW, or FRAUD.

## ✨ Features
- Upload invoice and verification document
- OCR-based text extraction using Tesseract.js
- Invoice field extraction
- Aadhaar / PAN detection
- Name matching validation
- Fraud detection and duplicate invoice check
- Risk scoring system
- Final decision: APPROVED / REVIEW / FRAUD
- Dummy payout simulation
- Dashboard with full details and raw OCR text

## 🛠️ Tech Stack
- Frontend: React.js, Bootstrap
- Backend: Node.js, Express.js
- Database: MongoDB
- OCR Engine: Tesseract.js
- Image Processing: Sharp