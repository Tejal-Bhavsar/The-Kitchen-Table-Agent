import { issueFormToken } from "@kta/worker";
import { calculatorConfig, formSecret } from "../../lib/server";
import { CalculatorForm } from "./calculator-form";

export const dynamic = "force-dynamic"; // a fresh form token on every visit
export const metadata = {
  title: "Job profit calculator · Kitchen Table Agent",
  description: "See your profit per job and what slow follow-up may cost. Interview concept, not a Builder Prime product.",
};

export default function CalculatorPage() {
  const config = calculatorConfig();
  const secret = formSecret();
  return (
    <CalculatorForm
      assumptions={{
        version: config.version,
        basis: config.basis,
        closeRateRetained: config.closeRateRetained,
        maxCloseRatePct: config.maxCloseRatePct,
      }}
      formToken={secret ? issueFormToken(secret, Date.now()) : null}
    />
  );
}
