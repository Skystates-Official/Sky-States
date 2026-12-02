import fs from "fs";
import path from "path";
import { validateStoredCoupon } from "./coupons.js";

export const PRICING = {
  registration: { normal: 99, "1on1": 499 },
  full: { normal: 3499, "1on1": 6499 },
  offline: { normal: 9999, "1on1": 9999 },
};

/** Single source of truth for displayed prices site-wide */
export function formatUsd(amount, { alwaysCents = false } = {}) {
  const value = Number(amount);
  const showCents = alwaysCents || !Number.isInteger(value);
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: showCents ? 2 : 0,
    maximumFractionDigits: showCents ? 2 : 0,
  })}`;
}

function readCouponLimits() {
  let minLimit = 10;

  try {
    const configPath = path.resolve("src/data/coupon-config.json");
    if (fs.existsSync(configPath)) {
      const configData = JSON.parse(fs.readFileSync(configPath, "utf8"));
      if (typeof configData.minLimit === "number")
        minLimit = configData.minLimit;
    }
  } catch {
    // use defaults
  }

  return { minLimit };
}

function validateLegacySkyCoupon(code, basePrice) {
  const cleanCode = (code || "").trim().toLowerCase();
  const match = cleanCode.match(/^sky(\d+)$/);
  if (!match) {
    return { valid: false, error: "Invalid coupon code." };
  }

  const discountAmount = parseInt(match[1], 10);
  const { minLimit } = readCouponLimits();

  if (discountAmount < minLimit) {
    return {
      valid: false,
      error: "Invalid coupon code or coupon has expired.",
    };
  }

  const appliedDiscount = Math.min(discountAmount, basePrice);
  const total = Math.max(0, basePrice - appliedDiscount);

  return {
    valid: true,
    code: cleanCode.toUpperCase(),
    discount: appliedDiscount,
    total,
  };
}

export async function validateCouponCode(
  code,
  basePrice,
  checkoutMode = "full",
) {
  const stored = await validateStoredCoupon(code, basePrice);
  if (stored.valid) return stored;

  const legacy = validateLegacySkyCoupon(code, basePrice);
  if (legacy.valid) return legacy;

  if (stored.error && stored.error !== "Invalid coupon code.") return stored;
  if (legacy.error && legacy.error !== "Invalid coupon code.") return legacy;
  return { valid: false, error: "Invalid coupon code." };
}

export async function calculateCheckoutTotal({
  mode = "registration",
  tier = "normal",
  couponCode = "",
  courseName = "",
}) {
  const checkoutMode =
    mode === "full" ? "full" : mode === "offline" ? "offline" : "registration";
  const selectedTier =
    checkoutMode === "offline" ? "normal" : tier === "1on1" ? "1on1" : "normal";
  let basePrice = PRICING[checkoutMode][selectedTier];
  
  const isAgentic = courseName && courseName.toLowerCase().includes("agentic");
  const isCyberAi = courseName && courseName.toLowerCase().includes("cyber") && courseName.toLowerCase().includes("ai");
  const isMultiModel = courseName && (courseName.toLowerCase().includes("multi-modal") || courseName.toLowerCase().includes("multi-model") || courseName.toLowerCase().includes("multimodel"));
  if (isAgentic) {
    if ((checkoutMode === "registration" || checkoutMode === "full") && selectedTier === "normal") {
      basePrice = 499;
    } else if ((checkoutMode === "registration" || checkoutMode === "full") && selectedTier === "1on1") {
      basePrice = 6999;
    }
  } else if (isCyberAi) {
    if ((checkoutMode === "registration" || checkoutMode === "full") && selectedTier === "normal") {
      basePrice = 99;
    } else if ((checkoutMode === "registration" || checkoutMode === "full") && selectedTier === "1on1") {
      basePrice = 4499;
    }
  } else if (isMultiModel) {
    if ((checkoutMode === "registration" || checkoutMode === "full") && selectedTier === "normal") {
      basePrice = 499;
    } else if ((checkoutMode === "registration" || checkoutMode === "full") && selectedTier === "1on1") {
      basePrice = 7999;
    }
  }

  const effectiveCouponCode = (couponCode || "").trim();
  const coupon = effectiveCouponCode
    ? await validateCouponCode(effectiveCouponCode, basePrice, checkoutMode)
    : null;
  const discount = coupon?.valid ? coupon.discount : 0;
  const total = Math.max(0, basePrice - discount);
  const amountCents = Math.round(total * 100);

  return {
    checkoutMode,
    selectedTier,
    basePrice,
    discount,
    total,
    amountCents,
    couponCode: coupon?.valid ? coupon.code : "",
    couponId: coupon?.valid ? coupon.couponId : null,
  };
}
