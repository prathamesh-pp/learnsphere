import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createPostgresTestPrisma } from "./postgres-test-helper.js";

const prisma = createPostgresTestPrisma("PG_COURSE_TEST_URL");

after(async () => prisma.$disconnect());

test("immutable text-array join matches PostgreSQL array_to_string", async () => {
  const rows = await prisma.$queryRaw<Array<{
    case_name: string;
    actual: string | null;
    expected: string | null;
  }>>`
    SELECT
      cases.case_name,
      public.learnsphere_join_text_array(cases.input_values, cases.separator) AS actual,
      array_to_string(cases.input_values, cases.separator) AS expected
    FROM (VALUES
      ('null array', NULL::text[], ' '::text),
      ('empty array', ARRAY[]::text[], ' '::text),
      ('single element', ARRAY['one']::text[], ' '::text),
      ('multiple elements', ARRAY['one', 'two']::text[], ' '::text),
      ('all-null elements', ARRAY[NULL, NULL]::text[], ' '::text),
      ('leading null element', ARRAY[NULL, 'one']::text[], ' '::text),
      ('trailing null element', ARRAY['one', NULL]::text[], ' '::text),
      ('consecutive null elements', ARRAY['one', NULL, NULL, 'two']::text[], ' '::text),
      ('null elements', ARRAY['one', NULL, 'three']::text[], ' '::text),
      ('empty-string element', ARRAY['one', '', 'three']::text[], ' '::text),
      ('empty delimiter', ARRAY['one', 'two']::text[], ''::text),
      ('empty delimiter with null element', ARRAY['one', NULL, 'two']::text[], ''::text),
      ('non-default lower bound', '[0:2]={one,two,three}'::text[], ' / '::text),
      ('null delimiter', ARRAY['one', 'two']::text[], NULL::text)
    ) AS cases(case_name, input_values, separator)
    ORDER BY cases.case_name
  `;

  assert.equal(rows.length, 14);
  for (const row of rows) {
    assert.equal(row.actual, row.expected, row.case_name);
  }
});

test("job listing search index keeps its weighted GIN expression and published predicate", async () => {
  const indexes = await prisma.$queryRaw<Array<{
    access_method: string;
    is_valid: boolean;
    is_ready: boolean;
    definition: string;
    predicate: string;
  }>>`
    SELECT
      access_method.amname AS access_method,
      index_info.indisvalid AS is_valid,
      index_info.indisready AS is_ready,
      pg_get_indexdef(index_info.indexrelid) AS definition,
      pg_get_expr(index_info.indpred, index_info.indrelid) AS predicate
    FROM pg_index AS index_info
    JOIN pg_class AS index_class ON index_class.oid = index_info.indexrelid
    JOIN pg_class AS table_class ON table_class.oid = index_info.indrelid
    JOIN pg_namespace AS table_namespace ON table_namespace.oid = table_class.relnamespace
    JOIN pg_am AS access_method ON access_method.oid = index_class.relam
    WHERE table_namespace.nspname = current_schema()
      AND table_class.relname = 'joblistings'
      AND index_class.relname = 'joblistings_search_idx'
  `;
  const helpers = await prisma.$queryRaw<Array<{ volatility: string }>>`
    SELECT pg_proc.provolatile::text AS volatility
    FROM pg_proc
    WHERE pg_proc.oid = to_regprocedure('public.learnsphere_join_text_array(text[],text)')
  `;

  const index = indexes[0];
  const helper = helpers[0];
  assert.ok(index, "expected the migrated job search index");
  assert.ok(helper, "expected the immutable text-array helper");
  assert.equal(indexes.length, 1);
  assert.equal(helpers.length, 1);
  assert.equal(helper.volatility, "i");

  const definition = index.definition.toLowerCase();
  assert.equal(index.access_method, "gin");
  assert.equal(index.is_valid, true);
  assert.equal(index.is_ready, true);
  assert.ok(definition.includes("to_tsvector('simple'::regconfig"));
  assert.ok(definition.includes("setweight(") && definition.includes("'a'::\"char\""));
  assert.ok(definition.includes("'b'::\"char\""));
  assert.ok(definition.includes("'c'::\"char\""));
  assert.ok(definition.includes("title"));
  assert.ok(definition.includes("learnsphere_join_text_array(skills"));
  assert.ok(definition.includes("description"));
  assert.match(index.predicate.toLowerCase(), /status\s*=\s*'published'/);
});
