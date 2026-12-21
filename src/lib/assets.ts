import { and, asc, count, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { assets, type Asset } from "@/db/schema";
import { escapeLikePattern } from "./tickets";
import type { AssetDTO, Paginated } from "./types";
import type { AssetListQuery } from "./validation";

export function serializeAsset(row: Asset): AssetDTO {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    location: row.location,
    status: row.status,
    category: row.category,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listAssets(
  query: AssetListQuery,
): Promise<Paginated<AssetDTO> & { categories: string[] }> {
  const conditions = [];
  if (query.q) {
    const pattern = `%${escapeLikePattern(query.q)}%`;
    conditions.push(
      or(
        ilike(assets.name, pattern),
        ilike(assets.code, pattern),
        ilike(assets.location, pattern),
        ilike(assets.category, pattern),
      ),
    );
  }
  if (query.status) conditions.push(eq(assets.status, query.status));
  if (query.category) conditions.push(eq(assets.category, query.category));
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [totalRows, rows, categoryRows] = await Promise.all([
    db.select({ value: count() }).from(assets).where(whereClause),
    db
      .select()
      .from(assets)
      .where(whereClause)
      .orderBy(asc(assets.name), asc(assets.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db
      .select({ category: assets.category })
      .from(assets)
      .groupBy(assets.category)
      .orderBy(sql`lower(${assets.category})`, asc(assets.category)),
  ]);

  return {
    items: rows.map(serializeAsset),
    total: Number(totalRows[0]?.value ?? 0),
    page: query.page,
    pageSize: query.pageSize,
    categories: categoryRows.map((row) => row.category),
  };
}
