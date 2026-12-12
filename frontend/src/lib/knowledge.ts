/**
 * Plain-language explanations of the existing PostgreSQL implementation.
 *
 * Everything here was checked against the SQL files in `database/`. SQL shown to the
 * user is copied from those files (or is the exact text that `format()` produces from
 * them). Nothing here is used to compute results: all results come from the database.
 */
import type { Rule } from "./types";

export interface RuleTypeInfo {
  label: string;
  concept: string;
  why: string;
  detects: string;
  /** The condition template exactly as written in evaluate_contract_rule (10_data_quality_engine.sql). */
  template: string;
}

export const RULE_TYPES: Record<string, RuleTypeInfo> = {
  NOT_NULL: {
    label: "NOT NULL",
    concept: "Column completeness",
    why: "Required values must exist. A record without its key cannot be joined, counted or traced.",
    detects: "Missing or blank values",
    template: "t.%I IS NULL OR BTRIM(t.%I::TEXT) = ''",
  },
  UNIQUE: {
    label: "UNIQUE",
    concept: "Uniqueness (candidate key)",
    why: "An identifier must point to exactly one record. Duplicates inflate counts and revenue.",
    detects: "Duplicate key values",
    template:
      "t.%I IS NOT NULL AND BTRIM(t.%I::TEXT) <> ''\nAND BTRIM(t.%I::TEXT) IN (\n    SELECT BTRIM(d.%I::TEXT)\n    FROM %I.%I d\n    WHERE d.%I IS NOT NULL AND BTRIM(d.%I::TEXT) <> ''\n    GROUP BY BTRIM(d.%I::TEXT)\n    HAVING COUNT(*) > 1\n)",
  },
  ACCEPTED_VALUES: {
    label: "ACCEPTED VALUES",
    concept: "Domain validation",
    why: "A value must belong to a known set, otherwise reports group it under an unexpected category.",
    detects: "Invalid or unexpected values",
    template: "t.%I IS NULL OR NOT (t.%I::TEXT = ANY (%L::TEXT[]))",
  },
  FOREIGN_KEY: {
    label: "FOREIGN KEY",
    concept: "Referential integrity",
    why: "A reference must point to a row that exists. Orphan references break joins and lose data.",
    detects: "References to missing parent rows",
    template: "NOT EXISTS (\n    SELECT 1 FROM %I.%I ref\n    WHERE BTRIM(ref.%I::TEXT) = BTRIM(t.%I::TEXT)\n)",
  },
  RANGE: {
    label: "RANGE",
    concept: "Numeric validation",
    why: "Numbers must stay within allowed limits.",
    detects: "Out-of-range numbers",
    template: "t.%I IS NULL OR t.%I::NUMERIC < %L::NUMERIC OR t.%I::NUMERIC > %L::NUMERIC",
  },
};

/** What a single configured rule checks, in words, using only its stored definition. */
export function describeRule(r: Pick<Rule, "rule_type" | "column_name" | "rule_parameters">): string {
  const p = (r.rule_parameters ?? {}) as Record<string, unknown>;
  switch (r.rule_type) {
    case "NOT_NULL": return `${r.column_name} must not be NULL or blank`;
    case "UNIQUE": return `Each ${r.column_name} must appear only once`;
    case "ACCEPTED_VALUES": {
      const v = Array.isArray(p.allowed_values) ? (p.allowed_values as string[]) : [];
      return `${r.column_name} must be one of: ${v.join(", ")}`;
    }
    case "FOREIGN_KEY":
      return `Every ${r.column_name} must exist in ${String(p.reference_schema)}.${String(p.reference_table)}.${String(p.reference_column)}`;
    case "RANGE": return `${r.column_name} must be between ${String(p.min)} and ${String(p.max)}`;
    default: return `${r.rule_type} check on ${r.column_name}`;
  }
}

const ident = (s: string) => (/^[a-z_][a-z0-9_]*$/.test(s) ? s : `"${s.replace(/"/g, '""')}"`);
const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * The WHERE condition evaluate_contract_rule builds for this rule: the template above with
 * format()'s %I / %L placeholders filled from the stored rule (same order as the SQL).
 */
export function ruleCondition(r: Pick<Rule, "rule_type" | "column_name" | "rule_parameters">, schema: string, table: string): string | null {
  const info = RULE_TYPES[r.rule_type];
  if (!info) return null;
  const p = (r.rule_parameters ?? {}) as Record<string, unknown>;
  const c = ident(r.column_name);
  let args: string[];
  switch (r.rule_type) {
    case "NOT_NULL": args = [c, c]; break;
    case "UNIQUE": args = [c, c, c, c, ident(schema), ident(table), c, c, c]; break;
    case "ACCEPTED_VALUES": {
      const v = Array.isArray(p.allowed_values) ? (p.allowed_values as string[]) : [];
      args = [c, c, literal(`{${v.join(",")}}`)];
      break;
    }
    case "FOREIGN_KEY":
      args = [ident(String(p.reference_schema)), ident(String(p.reference_table)), ident(String(p.reference_column)), c];
      break;
    case "RANGE": args = [c, c, literal(String(p.min)), c, literal(String(p.max))]; break;
    default: return null;
  }
  let i = 0;
  return info.template.replace(/%[IL]/g, () => args[i++] ?? "?");
}

/** Checks from Module 09 that are not contract rules (they write their own rule_runs rows). */
export const BASIC_CHECKS: Record<string, { fn: string; what: string; why: string; title?: string }> = {
  duplicate_order_id: {
    title: "Duplicate Orders",
    fn: "monitoring.check_duplicate_orders()",
    what: "Finds order_id values that appear more than once in raw.orders and stores each one in rule_violations.",
    why: "Duplicate orders inflate order counts and revenue.",
  },
  missing_customer_reference: {
    title: "Missing Customers",
    fn: "monitoring.check_missing_customers()",
    what: "Finds orders whose customer_id has no matching customer and stores them in rule_violations.",
    why: "Orders without a customer cannot be joined to customer data.",
  },
  payment_integrity_test: {
    title: "Payment Integrity",
    fn: "monitoring.diagnose_payment_integrity()",
    what: "Test run recorded by the root-cause tests (TEST 3): the violation count is the number of payments whose order does not exist.",
    why: "A payment without an order is money that cannot be attributed to any order.",
  },
};

export const INVESTIGATION_TYPES: Record<string, { label: string; what: string }> = {
  DUPLICATE_ORDERS: {
    label: "Duplicate orders",
    what: "Started from a failed uniqueness check on order_id. Tests whether duplicates exist in the raw data and whether loading caused them.",
  },
  MISSING_CUSTOMERS: {
    label: "Missing customers",
    what: "Started from a failed customer reference check. Tests whether the referenced customers are missing from the source data.",
  },
  PAYMENT_INTEGRITY: {
    label: "Payment integrity",
    what: "Started from a payment integrity failure. Tests whether payments refer to orders that do not exist.",
  },
};

/** Diagnostic functions each investigation type calls (read from the live definitions of
 *  monitoring.run_investigation; diagnose_* are in 13_root_cause_tests.sql). */
export const INVESTIGATION_FUNCTIONS: Record<string, { entry: string; diagnostic: string }> = {
  DUPLICATE_ORDERS: { entry: "monitoring.run_investigation(run_id, 'DUPLICATE_ORDERS')", diagnostic: "monitoring.diagnose_duplicate_orders()" },
  MISSING_CUSTOMERS: { entry: "monitoring.run_investigation(run_id, 'MISSING_CUSTOMERS')", diagnostic: "monitoring.diagnose_missing_customers()" },
  PAYMENT_INTEGRITY: { entry: "monitoring.run_investigation(run_id, 'PAYMENT_INTEGRITY')", diagnostic: "monitoring.diagnose_payment_integrity()" },
};

/** monitoring.get_downstream_impact, copied from database/11_data_linage.sql. */
export const DOWNSTREAM_SQL = `WITH RECURSIVE downstream AS (
    SELECT node_id, 0 AS depth, ARRAY[node_id] AS visited
    FROM monitoring.lineage_nodes
    WHERE schema_name = p_schema_name AND object_name = p_object_name
    UNION ALL
    SELECT e.downstream_node_id, d.depth + 1, d.visited || e.downstream_node_id
    FROM downstream d
    JOIN monitoring.lineage_edges e ON e.upstream_node_id = d.node_id
    WHERE NOT e.downstream_node_id = ANY(d.visited) AND d.depth < 20
)
SELECT n.schema_name || '.' || n.object_name, MIN(d.depth)::INTEGER
FROM downstream d
JOIN monitoring.lineage_nodes n ON d.node_id = n.node_id
WHERE d.depth > 0
GROUP BY n.schema_name, n.object_name
ORDER BY MIN(d.depth), n.schema_name, n.object_name;`;

/** Plain-language name for a configured contract rule, from its stored type and column. */
export function ruleTitle(r: Pick<Rule, "rule_type" | "column_name" | "rule_parameters">): string {
  const p = (r.rule_parameters ?? {}) as Record<string, unknown>;
  const col = r.column_name.replace(/_id$/, " ID").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  switch (r.rule_type) {
    case "NOT_NULL": return `Required ${col}`;
    case "UNIQUE": return `Unique ${col}s`;
    case "ACCEPTED_VALUES": return `Valid ${col}`;
    case "FOREIGN_KEY": { const t = String(p.reference_table ?? "").replace(/s$/, ""); return `Valid ${t.charAt(0).toUpperCase()}${t.slice(1)} References`; }
    case "RANGE": return `${col} Range`;
    default: return r.rule_type;
  }
}

/** Payment integrity diagnostic (13_root_cause_tests.sql): a STABLE function, not a scheduled rule. */
export const PAYMENT_DIAGNOSTIC = {
  fn: "monitoring.diagnose_payment_integrity()",
  what: "Payments in raw.order_payments whose order_id does not exist in raw.orders (also counts core orders without payments).",
  why: "A payment without an order is money that cannot be attributed to any order, and revenue figures become unreliable.",
  sql: `WITH raw_orphans AS (
    SELECT p.order_id
    FROM raw.order_payments p
    WHERE p.order_id IS NOT NULL
      AND NOT EXISTS (
          SELECT 1 FROM raw.orders o
          WHERE o.order_id::TEXT = p.order_id::TEXT
      )
)
-- … returned as jsonb_build_object('raw_orphan_payment_rows', (SELECT COUNT(*) FROM raw_orphans), …)`,
};
