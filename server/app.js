const express = require("express");
const cors = require("cors");
const multer = require("multer");
const Tesseract = require("tesseract.js");
const mongoose = require("mongoose");
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const app = express();

app.use(cors());
app.use(express.json());

// -------------------- Helpers --------------------
const normalizeName = (name) => {
  return name
    ?.toLowerCase()
    .replace(/[^a-z\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
};

const cleanAmount = (val) => {
  return Number(String(val || "").replace(/[^0-9.]/g, ""));
};

const cleanExtractedName = (name) => {
  if (!name) return null;
  return name
    .replace(/[^A-Za-z\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
};

const cleanInvoiceNumber = (value) => {
  if (!value) return null;
  let cleaned = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  cleaned = cleaned.replace(/^IINV/, "INV");
  cleaned = cleaned.replace(/^INVV/, "INV");
  return cleaned;
};

const preprocessImage = async (inputPath) => {
  const ext = path.extname(inputPath);
  const outputPath = inputPath.replace(ext, "") + "-processed.png";

  await sharp(inputPath)
    .resize({ width: 1800, withoutEnlargement: false })
    .grayscale()
    .normalize()
    .sharpen()
    .png()
    .toFile(outputPath);

  return outputPath;
};

const extractTextFromImage = async (file) => {
  const processedPath = await preprocessImage(file.path);

  const result = await Tesseract.recognize(processedPath, "eng", {
    logger: (m) => {
      if (m.status === "recognizing text") {
        console.log(`OCR Progress: ${Math.round(m.progress * 100)}%`);
      }
    },
  });

  return {
    text: result.data.text || "",
    confidence: Math.round(result.data.confidence || 0),
  };
};

const isLikelyName = (line) => {
  if (!line) return false;

  const cleaned = line.trim().replace(/[^A-Z\s]/g, "").replace(/\s+/g, " ");

  return (
    /^[A-Z][A-Z\s]{2,}$/.test(cleaned) &&
    !cleaned.includes("COMPANY") &&
    !cleaned.includes("INVOICE") &&
    !cleaned.includes("ITEM") &&
    !cleaned.includes("DESCRIPTION") &&
    !cleaned.includes("QUANTITY") &&
    !cleaned.includes("PRICE") &&
    !cleaned.includes("TOTAL") &&
    !cleaned.includes("AMOUNT") &&
    !cleaned.includes("SUBTOTAL") &&
    !cleaned.includes("TAX") &&
    !cleaned.includes("DATE") &&
    !cleaned.includes("DUE") &&
    !cleaned.includes("STREET") &&
    !cleaned.includes("GOVERNMENT") &&
    !cleaned.includes("INDIA") &&
    !cleaned.includes("DOB") &&
    !cleaned.includes("GENDER") &&
    cleaned.split(" ").length <= 4
  );
};

const extractInvoiceNumber = (text, lines) => {
  const strongPatterns = [
    /\bI?INV[-\/]?\d+[A-Z0-9\-\/]*\b/i,
    /\bINVOICE[-\/]?\d+[A-Z0-9\-\/]*\b/i,
    /\bBILL[-\/]?\d+[A-Z0-9\-\/]*\b/i,
  ];

  for (const pattern of strongPatterns) {
    const match = text.match(pattern);
    if (match) return cleanInvoiceNumber(match[0]);
  }

  for (const line of lines) {
    if (/invoice|bill|ref/i.test(line)) {
      const match = line.match(/([A-Z]{2,}[-\/]?\d+[A-Z0-9\-\/]*)/i);
      if (match) return cleanInvoiceNumber(match[1]);
    }
  }

  return null;
};

const extractCustomerName = (text, lines) => {
  for (let i = 0; i < lines.length; i++) {
    const current = lines[i].toLowerCase();

    if (
      current.includes("billing to") ||
      current.includes("billing yo") ||
      current.includes("bill to") ||
      current.includes("ship to") ||
      current === "to:" ||
      current.includes("customer")
    ) {
      const nextLine = cleanExtractedName(lines[i + 1]?.trim());
      if (isLikelyName((nextLine || "").toUpperCase())) {
        return nextLine;
      }
    }
  }

  const regexPatterns = [
    /customer\s*name[:\s-]*([A-Za-z\s]+)/i,
    /bill\s*to[:\s-]*([A-Za-z\s]+)/i,
    /ship\s*to[:\s-]*([A-Za-z\s]+)/i,
    /name[:\s-]*([A-Za-z\s]+)/i,
  ];

  for (const pattern of regexPatterns) {
    const match = text.match(pattern);
    if (match?.[1]) {
      const candidate = cleanExtractedName(match[1]);
      if (
        candidate &&
        candidate.length >= 3 &&
        !/item|total|amount|invoice|description/i.test(candidate)
      ) {
        return candidate;
      }
    }
  }

  const fallback = lines.find((line) => {
    const cleaned = cleanExtractedName(line);
    return cleaned && isLikelyName(cleaned.toUpperCase());
  });

  return cleanExtractedName(fallback) || null;
};

const extractAmounts = (text) => {
  let amount = null;
  let totalAmount = null;

  const subtotalMatch = text.match(
    /(?:subtotal|sub total|net amount|taxable amount)[:\s₹£¥€$-]*([\d,]+(?:\.\d{1,2})?)/i
  );
  if (subtotalMatch?.[1]) amount = subtotalMatch[1];

  const totalMatch = text.match(
    /(?:grand total|total amount|amount due|net payable|final amount|total)[:\s₹£¥€$-]*([\d,]+(?:\.\d{1,2})?)/i
  );
  if (totalMatch?.[1]) totalAmount = totalMatch[1];

  const numericSubtotal = cleanAmount(amount);
  const numericTotal = cleanAmount(totalAmount);

  if (
    numericSubtotal > 0 &&
    numericTotal > 0 &&
    numericTotal > numericSubtotal * 10
  ) {
    totalAmount = String(numericTotal.toString().slice(1));
  }

  const allMoney = [...text.matchAll(/(?:₹|Rs\.?|INR|£|¥|€|\$)?\s*([\d,]+(?:\.\d{1,2})?)/gi)]
    .map((m) => cleanAmount(m[1]))
    .filter((n) => n > 0);

  const uniqueMoney = [...new Set(allMoney)].sort((a, b) => a - b);

  if (!totalAmount && uniqueMoney.length > 0) {
    totalAmount = String(uniqueMoney[uniqueMoney.length - 1]);
  }

  if (!amount && uniqueMoney.length > 1) {
    amount = String(uniqueMoney[uniqueMoney.length - 2]);
  }

  if (!amount && uniqueMoney.length === 1) {
    amount = String(uniqueMoney[0]);
  }

  return { amount, totalAmount };
};

const extractInvoiceFields = (invoiceText) => {
  const lines = invoiceText
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const invoiceNumber = extractInvoiceNumber(invoiceText, lines);
  const customerName = extractCustomerName(invoiceText, lines);
  const { amount, totalAmount } = extractAmounts(invoiceText);

  return {
    invoiceNumber,
    customerName,
    amount,
    totalAmount,
  };
};

const extractDocumentName = (docText) => {
  const lines = docText
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const skipWords = [
    "GOVERNMENT",
    "INDIA",
    "DOB",
    "GENDER",
    "MALE",
    "FEMALE",
    "AADHAAR",
    "IDENTITY",
    "MY",
  ];

  const nameLabelMatch = docText.match(/Name[:\s-]*([A-Za-z\s]+)/i);
  if (nameLabelMatch?.[1]) {
    const cleaned = cleanExtractedName(nameLabelMatch[1]);
    if (cleaned && cleaned.length >= 5) return cleaned;
  }

  for (let i = 0; i < lines.length; i++) {
    const current = lines[i].toUpperCase();
    if (current.includes("DOB")) {
      const prevLine = cleanExtractedName(lines[i - 1]);
      if (
        prevLine &&
        prevLine.length >= 5 &&
        !skipWords.some((word) => prevLine.toUpperCase().includes(word))
      ) {
        return prevLine;
      }
    }
  }

  for (const line of lines) {
    const cleaned = cleanExtractedName(line);

    if (
      cleaned &&
      cleaned.length >= 5 &&
      isLikelyName(cleaned.toUpperCase()) &&
      !skipWords.some((word) => cleaned.toUpperCase().includes(word))
    ) {
      return cleaned;
    }
  }

  return null;
};

// -------------------- MongoDB --------------------
mongoose
  .connect("mongodb://127.0.0.1:27017/payoutDB")
  .then(() => console.log("MongoDB Connected ✅"))
  .catch((err) => console.log(err));

const payoutSchema = new mongoose.Schema({
  invoiceNumber: String,
  customerName: String,
  amount: String,
  totalAmount: String,

  documentType: String,
  documentNumber: String,
  docName: String,

  invoiceConfidence: Number,
  documentConfidence: Number,

  rawInvoiceText: String,
  rawDocumentText: String,

  isFraud: Boolean,
  reasons: [String],
  fraudExplanation: String,
  riskScore: Number,
  riskLevel: String,
  finalDecision: String,

  transactionId: String,
  status: String,

  createdAt: {
    type: Date,
    default: Date.now,
  },
});

const Payout = mongoose.model("Payout", payoutSchema);

// -------------------- Multer --------------------
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    if (!fs.existsSync("uploads")) {
      fs.mkdirSync("uploads");
    }
    cb(null, "uploads/");
  },
  filename: function (req, file, cb) {
    cb(null, Date.now() + "-" + file.originalname);
  },
});

const upload = multer({ storage });

// -------------------- Routes --------------------
app.post(
  "/upload",
  upload.fields([
    { name: "invoice", maxCount: 1 },
    { name: "document", maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      const invoiceFile = req.files?.invoice?.[0];
      const documentFile = req.files?.document?.[0];

      if (!invoiceFile) {
        return res.status(400).json({ message: "Invoice file is required ❌" });
      }

      if (!documentFile) {
        return res.status(400).json({
          message: "Verification document is required ❌",
        });
      }

      const invoiceResult = await extractTextFromImage(invoiceFile);
      const invoiceText = invoiceResult.text;
      const invoiceConfidence = invoiceResult.confidence;

      const docResult = await extractTextFromImage(documentFile);
      const docText = docResult.text;
      const documentConfidence = docResult.confidence;

      console.log("----- INVOICE OCR TEXT -----");
      console.log(invoiceText);
      console.log("----- DOCUMENT OCR TEXT -----");
      console.log(docText);

      const {
        invoiceNumber,
        customerName,
        amount,
        totalAmount,
      } = extractInvoiceFields(invoiceText);

      let documentType = null;
      let documentNumber = null;
      let docName = null;

      const panMatch = docText.match(/[A-Z]{5}[0-9]{4}[A-Z]/);
      const aadhaarMatch =
        docText.match(/\b\d{4}\s?\d{4}\s?\d{4}\b/) ||
        docText.match(/\b\d{12}\b/);

      if (panMatch) {
        documentType = "PAN";
        documentNumber = panMatch[0];
        docName = extractDocumentName(docText);
      } else if (aadhaarMatch) {
        documentType = "AADHAAR";
        documentNumber = aadhaarMatch[0].replace(/\s/g, "");
        docName = extractDocumentName(docText);
      }

      let isFraud = false;
      let reasons = [];
      let riskScore = 0;

      const numericAmount = cleanAmount(amount);
      const numericTotalAmount = cleanAmount(totalAmount);

      if (!invoiceNumber || !customerName || !amount || !totalAmount) {
        isFraud = true;
        reasons.push(
          "Invoice validation failed: Missing fields (invoice number / customer name / amount / total amount)"
        );
        riskScore += 30;
      }

      if (!numericAmount || numericAmount <= 0) {
        isFraud = true;
        reasons.push(`Invalid amount detected: ${amount || "not found"}`);
        riskScore += 20;
      }

      if (
        numericTotalAmount &&
        numericAmount &&
        numericTotalAmount < numericAmount
      ) {
        isFraud = true;
        reasons.push(
          `Total amount mismatch: total ${totalAmount} is less than amount ${amount}`
        );
        riskScore += 20;
      }

      if (!documentType || !documentNumber) {
        isFraud = true;
        reasons.push(
          "Verification document validation failed: PAN or Aadhaar not detected properly"
        );
        riskScore += 20;
      }

      if (!docName) {
        isFraud = true;
        reasons.push("Document name not detected from verification document");
        riskScore += 15;
      }

      if (invoiceConfidence < 60) {
        reasons.push(`Low invoice OCR confidence (${invoiceConfidence}%)`);
        riskScore += 10;
      }

      if (documentConfidence < 45) {
        reasons.push(`Low document OCR confidence (${documentConfidence}%)`);
        riskScore += 10;
      }

      if (documentType === "PAN" && documentNumber) {
        if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(documentNumber)) {
          isFraud = true;
          reasons.push(`Invalid PAN format detected: ${documentNumber}`);
          riskScore += 20;
        }
      }

      if (documentType === "AADHAAR" && documentNumber) {
        if (!/^\d{12}$/.test(documentNumber)) {
          isFraud = true;
          reasons.push(`Invalid Aadhaar format detected: ${documentNumber}`);
          riskScore += 20;
        }
      }

      const normalizedInvoiceName = normalizeName(customerName);
      const normalizedDocName = normalizeName(docName);

      if (normalizedInvoiceName && normalizedDocName) {
        const isNameMatched =
          normalizedInvoiceName.includes(normalizedDocName) ||
          normalizedDocName.includes(normalizedInvoiceName);

        if (!isNameMatched) {
          isFraud = true;
          reasons.push(
            `Name mismatch: Invoice="${customerName}" vs Document="${docName}"`
          );
          riskScore += 25;
        }
      }

      if (invoiceNumber) {
        const existingInvoice = await Payout.findOne({ invoiceNumber });
        if (existingInvoice) {
          isFraud = true;
          reasons.push(
            `Duplicate invoice detected: ${invoiceNumber} already exists`
          );
          riskScore += 40;
        }
      }

      let riskLevel = "LOW";
      if (riskScore > 60) riskLevel = "HIGH";
      else if (riskScore > 30) riskLevel = "MEDIUM";

      const transactionId = "TXN" + Date.now();

      let payoutStatus = "";
      let finalDecision = "";

      if (riskLevel === "HIGH") {
        payoutStatus = "FAILED ❌";
        finalDecision = "FRAUD";
      } else if (riskLevel === "MEDIUM") {
        payoutStatus = "PENDING REVIEW ⚠️";
        finalDecision = "REVIEW";
      } else {
        payoutStatus = "SUCCESS ✅";
        finalDecision = "APPROVED";
      }

      const fraudExplanation =
        reasons.length > 0
          ? "Case processed with observations: " + reasons.join("; ")
          : "No fraud detected. All validations passed successfully.";

      const newPayout = new Payout({
        invoiceNumber,
        customerName,
        amount,
        totalAmount,
        documentType,
        documentNumber,
        docName,
        invoiceConfidence,
        documentConfidence,
        rawInvoiceText: invoiceText,
        rawDocumentText: docText,
        isFraud,
        reasons,
        fraudExplanation,
        riskScore,
        riskLevel,
        finalDecision,
        transactionId,
        status: payoutStatus,
      });

      await newPayout.save();

      res.json({
        message: "Full Process Completed & Saved ✅",
        extractedData: {
          invoiceNumber,
          customerName,
          amount,
          totalAmount,
          invoiceConfidence,
        },
        documentData: {
          documentType,
          documentNumber,
          docName,
          documentConfidence,
        },
        fraudCheck: {
          isFraud,
          reasons,
          fraudExplanation,
        },
        riskAnalysis: {
          score: riskScore,
          level: riskLevel,
          finalDecision,
        },
        payout: {
          transactionId,
          status: payoutStatus,
        },
      });
    } catch (error) {
      res.status(500).json({
        message: "OCR failed ❌",
        error: error.message,
      });
    }
  }
);

app.get("/payouts", async (req, res) => {
  try {
    const data = await Payout.find().sort({ createdAt: -1 });
    res.json(data);
  } catch (error) {
    res.status(500).json({
      message: "Error fetching payouts ❌",
    });
  }
});

app.put("/update-status/:id", async (req, res) => {
  try {
    const { status } = req.body;

    const updated = await Payout.findByIdAndUpdate(
      req.params.id,
      { status },
      { new: true }
    );

    res.json(updated);
  } catch (err) {
    res.status(500).json({ message: "Update failed ❌" });
  }
});

app.get("/", (req, res) => {
  res.send("Server is running 🚀");
});

const PORT = 5000;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});