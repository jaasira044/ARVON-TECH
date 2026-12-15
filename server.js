
const express = require("express");
const cors = require("cors");
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
require("dotenv").config();

const { initializeApp, cert } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

// FIREBASE INITIALIZATION
// Render: FIREBASE_SERVICE_ACCOUNT environment variable
// Local: backend/serviceAccountKey.json

let serviceAccount;

try {
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    serviceAccount = JSON.parse(
      process.env.FIREBASE_SERVICE_ACCOUNT
    );
  } else {
    serviceAccount = require("./serviceAccountKey.json");
  }

  initializeApp({
    credential: cert(serviceAccount),
  });
} catch (error) {
  console.error("Firebase initialization failed:", error.message);
  process.exit(1);
}

const adminAuth = getAuth();
const adminDb = getFirestore();

const app = express();

// CORS
app.use(cors());
app.use(express.json());

// FIREBASE TOKEN VERIFICATION
async function verifyFirebaseToken(req, res, next) {
  try {
    const authHeader = req.headers.authorization || "";

    if (!authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Login required",
      });
    }

    const token = authHeader.split("Bearer ")[1];
    const decoded = await adminAuth.verifyIdToken(token);

    req.user = decoded;
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Invalid login token",
    });
  }
}

// ADMIN VERIFICATION
function verifyAdmin(req, res, next) {
  if (!process.env.ADMIN_UID) {
    return res.status(500).json({
      success: false,
      message: "Admin UID is not configured",
    });
  }

  if (req.user.uid !== process.env.ADMIN_UID) {
    return res.status(403).json({
      success: false,
      message: "Admin access required",
    });
  }

  next();
}

// STORAGE FOLDERS
const uploadFolder = path.join(__dirname, "uploads");
const paymentFolder = path.join(__dirname, "private-payments");

if (!fs.existsSync(uploadFolder)) {
  fs.mkdirSync(uploadFolder, { recursive: true });
}

if (!fs.existsSync(paymentFolder)) {
  fs.mkdirSync(paymentFolder, { recursive: true });
}

// ADMIN FILE UPLOAD STORAGE
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadFolder);
  },

  filename: (req, file, cb) => {
    const type = req.path.includes("offer-letter")
      ? "offer-letter"
      : req.path.includes("certificate")
      ? "certificate"
      : req.path.includes("/qr")
      ? "qr"
      : "";

    const ext = path.extname(file.originalname).toLowerCase();

    const fileNames = {
      "offer-letter": `offer-letter${ext}`,
      certificate: `certificate${ext}`,
      qr: `upi-qr${ext}`,
    };

    if (!fileNames[type]) {
      return cb(new Error("Invalid upload route"));
    }

    cb(null, fileNames[type]);
  },
});

// ADMIN FILE UPLOAD
const upload = multer({
  storage,

  limits: {
    fileSize: 5 * 1024 * 1024,
  },

  fileFilter: (req, file, cb) => {
    const route = req.path;
    const ext = path.extname(file.originalname).toLowerCase();

    if (route.includes("offer-letter") && ext === ".pdf") {
      return cb(null, true);
    }

    if (
      route.includes("certificate") &&
      [".png", ".jpg", ".jpeg", ".pdf"].includes(ext)
    ) {
      return cb(null, true);
    }

    if (
      route.includes("/qr") &&
      [".png", ".jpg", ".jpeg"].includes(ext)
    ) {
      return cb(null, true);
    }

    cb(new Error("Invalid file type. Please select the correct document."));
  },
});

// PRIVATE PAYMENT SCREENSHOT STORAGE
const paymentStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, paymentFolder);
  },

  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const uniqueName = `${crypto.randomUUID()}${ext}`;

    cb(null, uniqueName);
  },
});

const paymentUpload = multer({
  storage: paymentStorage,

  limits: {
    fileSize: 5 * 1024 * 1024,
  },

  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();

    if ([".png", ".jpg", ".jpeg"].includes(ext)) {
      return cb(null, true);
    }

    cb(new Error("Payment proof must be PNG, JPG, or JPEG."));
  },
});

// BACKEND STATUS
app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "Welcome to ARVON Backend!",
    status: "Server is running",
  });
});

// FIREBASE LOGIN VERIFICATION
app.post("/api/auth/verify", async (req, res) => {
  try {
    const authHeader = req.headers.authorization || "";

    if (!authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Firebase login token missing",
      });
    }

    const token = authHeader.split("Bearer ")[1];

    const decodedToken = await adminAuth.verifyIdToken(token);

    res.json({
      success: true,
      uid: decodedToken.uid,
      email: decodedToken.email,
      message: "Firebase user verified",
    });
  } catch (error) {
    res.status(401).json({
      success: false,
      message: "Invalid or expired Firebase login token",
    });
  }
});

// OFFER LETTER UPLOAD
app.post(
  "/api/admin/upload/offer-letter",
  upload.single("template"),
  (req, res) => {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Please select ARVON Offer Letter PDF",
      });
    }

    res.json({
      success: true,
      message: "ARVON Offer Letter uploaded successfully",
      fileName: req.file.filename,
      fileUrl: `/uploads/${req.file.filename}`,
    });
  }
);

// CERTIFICATE UPLOAD
app.post(
  "/api/admin/upload/certificate",
  upload.single("template"),
  (req, res) => {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Please select ARVON Certificate image or PDF",
      });
    }

    res.json({
      success: true,
      message: "ARVON Certificate uploaded successfully",
      fileName: req.file.filename,
      fileUrl: `/uploads/${req.file.filename}`,
    });
  }
);

// UPI QR UPLOAD
app.post(
  "/api/admin/upload/qr",
  verifyFirebaseToken,
  verifyAdmin,
  upload.single("qr"),
  (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: "Please select a QR image",
        });
      }

      res.json({
        success: true,
        message: "UPI QR uploaded successfully",
        fileName: req.file.filename,
        fileUrl: `/uploads/${req.file.filename}`,
      });
    } catch (error) {
      console.error("QR upload error:", error);

      res.status(500).json({
        success: false,
        message: "Unable to save QR image",
      });
    }
  }
);

// STUDENT SUBMITS PAYMENT PROOF
app.post(
  "/api/payment/submit-proof",
  verifyFirebaseToken,
  paymentUpload.single("screenshot"),
  async (req, res) => {
    try {
      const registrationId = String(
        req.body.registrationId || ""
      ).trim();

      const utr = String(req.body.utr || "").trim();
      const duration = String(req.body.duration || "").trim();

      const fees = {
        "1 Month": 99,
        "3 Months": 199,
      };

      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: "Please upload payment screenshot",
        });
      }

      if (
        !registrationId ||
        !utr ||
        utr.length < 6 ||
        !fees[duration]
      ) {
        fs.unlinkSync(req.file.path);

        return res.status(400).json({
          success: false,
          message: "Invalid registration, UTR or duration",
        });
      }

      // VERIFY INTERNSHIP REGISTRATION
      const internshipRef = adminDb
        .collection("users")
        .doc(req.user.uid)
        .collection("internships")
        .doc(registrationId);

      const internshipDoc = await internshipRef.get();

      if (!internshipDoc.exists) {
        fs.unlinkSync(req.file.path);

        return res.status(404).json({
          success: false,
          message: "Internship registration not found",
        });
      }

      const internship = internshipDoc.data();

      if (internship.duration !== duration) {
        fs.unlinkSync(req.file.path);

        return res.status(400).json({
          success: false,
          message: "Internship duration mismatch",
        });
      }

      // CHECK ALL TASKS APPROVED
      const workflow = internship.workflow || [];

      const allTasksApproved =
        workflow.length > 0 &&
        workflow.every(
          (task) => task.status === "approved"
        );

      if (!allTasksApproved) {
        fs.unlinkSync(req.file.path);

        return res.status(403).json({
          success: false,
          message: "Complete and get approval for all tasks first",
        });
      }

      // PREVENT DUPLICATE PAYMENT REQUEST
      const existingPayments = await adminDb
        .collection("certificatePayments")
        .where("uid", "==", req.user.uid)
        .where("registrationId", "==", registrationId)
        .get();

      const alreadyPaidOrPending = existingPayments.docs.some(
        (doc) => {
          const status = doc.data().paymentStatus;

          return (
            status === "pending" ||
            status === "approved"
          );
        }
      );

      if (alreadyPaidOrPending) {
        fs.unlinkSync(req.file.path);

        return res.status(409).json({
          success: false,
          message: "A payment request already exists for this internship",
        });
      }

      // SAVE PAYMENT DETAILS
      const paymentRef = adminDb
        .collection("certificatePayments")
        .doc();

      await paymentRef.set({
        paymentId: paymentRef.id,
        registrationId,
        uid: req.user.uid,
        email: req.user.email || "",
        studentName: internship.name || "",
        domain: internship.domain || "",
        duration,
        amount: fees[duration],
        utr,
        proofFile: req.file.filename,
        paymentStatus: "pending",
        submittedAt: new Date().toISOString(),
        reviewedAt: null,
        reviewedBy: null,
      });

      res.json({
        success: true,
        message: "Payment submitted for admin review",
        paymentId: paymentRef.id,
        paymentStatus: "pending",
        amount: fees[duration],
      });
    } catch (error) {
      console.error("Payment submit error:", error);

      res.status(500).json({
        success: false,
        message: "Unable to submit payment",
      });
    }
  }
);

// STUDENT PAYMENT STATUS
app.get(
  "/api/payment/my-status",
  verifyFirebaseToken,
  async (req, res) => {
    try {
      const registrationId = String(
        req.query.registrationId || ""
      ).trim();

      if (!registrationId) {
        return res.status(400).json({
          success: false,
          message: "Registration ID required",
        });
      }

      const snapshot = await adminDb
        .collection("certificatePayments")
        .where("uid", "==", req.user.uid)
        .where("registrationId", "==", registrationId)
        .get();

      if (snapshot.empty) {
        return res.json({
          success: true,
          paymentStatus: "not_submitted",
        });
      }

      const payments = snapshot.docs.map(
        (doc) => doc.data()
      );

      payments.sort(
        (a, b) =>
          new Date(b.submittedAt).getTime() -
          new Date(a.submittedAt).getTime()
      );

      const latestPayment = payments[0];

      res.json({
        success: true,
        paymentStatus: latestPayment.paymentStatus,
        amount: latestPayment.amount,
        duration: latestPayment.duration,
        utr: latestPayment.utr,
      });
    } catch (error) {
      console.error("Payment status error:", error);

      res.status(500).json({
        success: false,
        message: "Unable to fetch payment status",
      });
    }
  }
);

// ADMIN VIEW PRIVATE PAYMENT SCREENSHOT
app.get(
  "/api/admin/payment-proof/:paymentId",
  verifyFirebaseToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const paymentDoc = await adminDb
        .collection("certificatePayments")
        .doc(req.params.paymentId)
        .get();

      if (!paymentDoc.exists) {
        return res.status(404).json({
          success: false,
          message: "Payment not found",
        });
      }

      const proofFile = paymentDoc.data().proofFile;

      if (!proofFile) {
        return res.status(404).json({
          success: false,
          message: "Payment screenshot not found",
        });
      }

      const proofPath = path.join(
        paymentFolder,
        proofFile
      );

      if (!fs.existsSync(proofPath)) {
        return res.status(404).json({
          success: false,
          message: "Screenshot file is missing",
        });
      }

      res.sendFile(proofPath);
    } catch (error) {
      console.error("Payment proof access error:", error);

      res.status(500).json({
        success: false,
        message: "Unable to open payment proof",
      });
    }
  }
);

// ADMIN FETCH PENDING PAYMENTS
app.get(
  "/api/admin/payments",
  verifyFirebaseToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const snapshot = await adminDb
        .collection("certificatePayments")
        .where("paymentStatus", "==", "pending")
        .get();

      const payments = snapshot.docs.map(
        (doc) => ({
          ...doc.data(),
          paymentId: doc.id,
        })
      );

      res.json({
        success: true,
        payments,
      });
    } catch (error) {
      console.error("Fetch payments error:", error);

      res.status(500).json({
        success: false,
        message: "Unable to fetch payments",
      });
    }
  }
);

// ADMIN APPROVE / REJECT PAYMENT
app.post(
  "/api/admin/payments/:paymentId/review",
  verifyFirebaseToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const action = String(
        req.body.action || ""
      ).toLowerCase();

      if (
        !["approve", "reject"].includes(action)
      ) {
        return res.status(400).json({
          success: false,
          message: "Action must be approve or reject",
        });
      }

      const paymentRef = adminDb
        .collection("certificatePayments")
        .doc(req.params.paymentId);

      const paymentDoc = await paymentRef.get();

      if (!paymentDoc.exists) {
        return res.status(404).json({
          success: false,
          message: "Payment request not found",
        });
      }

      const payment = paymentDoc.data();

      if (payment.paymentStatus !== "pending") {
        return res.status(400).json({
          success: false,
          message: "Payment has already been reviewed",
        });
      }

      await paymentRef.update({
        paymentStatus:
          action === "approve"
            ? "approved"
            : "rejected",

        reviewedAt: new Date().toISOString(),
        reviewedBy: req.user.uid,
      });

      res.json({
        success: true,
        message:
          action === "approve"
            ? "Payment approved successfully"
            : "Payment rejected",

        paymentStatus:
          action === "approve"
            ? "approved"
            : "rejected",
      });
    } catch (error) {
      console.error("Payment review error:", error);

      res.status(500).json({
        success: false,
        message: "Unable to review payments",
      });
    }
  }
);

// PUBLIC ADMIN TEMPLATE FILES
// Payment screenshots are NOT publicly served.
app.use(
  "/uploads",
  express.static(uploadFolder)
);

// UPLOAD ERROR HANDLER
app.use((err, req, res, next) => {
  console.error("Upload error:", err.message);

  res.status(400).json({
    success: false,
    message: err.message || "Upload failed",
  });
});

// START SERVER
const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(`ARVON server running on port ${PORT}`);
});
