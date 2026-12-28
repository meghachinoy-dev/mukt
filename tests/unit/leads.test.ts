import { describe, it, expect } from "vitest";
import {
  parsePastedEnquiry,
  parseIndiaMartPushPayload,
} from "@/lib/domain/lead-parser";

describe("Phase 6 lead parsers (paste EN/HI + official IndiaMART Push API)", () => {
  it("extracts name, phone, area, and pest from English pasted enquiry", () => {
    const p = parsePastedEnquiry(
      "Hi, my name is Priya Nair. Urgent termite problem in Andheri West. Call 098201 55109."
    );
    expect(p.name).toBe("Priya Nair");
    expect(p.phone).toBe("+919820155109");
    expect(p.area).toBe("Andheri West");
    expect(p.pestType).toBe("Termite");
  });

  it("extracts name, phone, area, and pest from Hindi pasted enquiry", () => {
    const p = parsePastedEnquiry(
      "मेरा नाम राकेश वर्मा, ठाणे में कॉकरोच के लिए पेस्ट कंट्रोल चाहिए। नंबर 9820144332"
    );
    expect(p.phone).toBe("+919820144332");
    expect(p.area).toBe("ठाणे");
    expect(p.pestType).toBe("Cockroach");
  });

  it("parses official IndiaMART CRM Push API payload shape accurately", () => {
    const parsed = parseIndiaMartPushPayload({
      CODE: 200,
      STATUS: "SUCCESS",
      RESPONSE: {
        UNIQUE_QUERY_ID: "621654886",
        QUERY_TYPE: "B",
        QUERY_TIME: "2026-12-28 10:15:00",
        SENDER_NAME: "Prabhat",
        SENDER_MOBILE: "+91-9999999999",
        SENDER_EMAIL: "prabhat@example.com",
        SUBJECT: "Requirement for Commercial Kitchen Pest Control",
        SENDER_ADDRESS: "Sec 135, Noida",
        SENDER_CITY: "Noida",
        QUERY_PRODUCT_NAME: "Commercial Kitchen Pest Control",
        QUERY_MESSAGE: "Need monthly cockroach control for restaurant kitchen.",
      },
    });
    expect(parsed).not.toBeNull();
    expect(parsed!.externalQueryId).toBe("621654886");
    expect(parsed!.name).toBe("Prabhat");
    expect(parsed!.phone).toBe("+919999999999");
    expect(parsed!.pestType).toBe("Cockroach");
  });
});
