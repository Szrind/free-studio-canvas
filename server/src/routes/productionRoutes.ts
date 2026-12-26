import fs from "node:fs";
import fsp from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  AssembleEpisodeRequestSchema,
  CompositeQuoteRequestSchema,
  CompositeRunRequestSchema,
  KeyframeGenerateRequestSchema,
  KeyframeQuoteRequestSchema,
  RenoiseSubjectKindSchema,
  StudioError,
} from "@studio/shared";
import type { ProductionService } from "../core/productionService.js";

export interface ProductionRouteDeps {
  productionService: ProductionService;
}

/**
 * 掛載 Phase 5 進階製片三件套全部 13 條 REST API 路由：
 * - Pillar 1：分鏡視覺首幀牆（報價、生成、選圖、鋪畫布）
 * - Pillar 2：多段 Clip 一鍵串片匯出完整單集 MP4（列表、串片、刪除）
 * - Pillar 3：雙庫角色＋道具合圖減負（Renoise Subjects 查寫、縮圖快取代理、合圖歷史／報價／執行）
 */
export async function registerProductionRoutes(
  app: FastifyInstance,
  deps: ProductionRouteDeps
): Promise<void> {
  const { productionService } = deps;

  // === Pillar 1：分鏡視覺首幀牆 ===
  app.post<{ Params: { id: string; ideaId: string } }>(
    "/api/projects/:id/ideas/:ideaId/keyframes/quote",
    async (req) => {
      const body = KeyframeQuoteRequestSchema.parse(req.body);
      return productionService.quoteShotKeyframes(req.params.id, req.params.ideaId, body);
    }
  );

  app.post<{ Params: { id: string; ideaId: string } }>(
    "/api/projects/:id/ideas/:ideaId/keyframes/generate",
    async (req) => {
      const body = KeyframeGenerateRequestSchema.parse(req.body);
      return productionService.generateShotKeyframes(req.params.id, req.params.ideaId, body);
    }
  );

  app.patch<{ Params: { id: string; ideaId: string; shotId: string } }>(
    "/api/projects/:id/ideas/:ideaId/shots/:shotId/keyframe-select",
    async (req) => {
      const BodySchema = z.object({
        keyframeId: z.string().min(1, "必須指定 keyframeId"),
      });
      const body = BodySchema.parse(req.body);
      return productionService.selectShotKeyframe(
        req.params.id,
        req.params.ideaId,
        req.params.shotId,
        body.keyframeId
      );
    }
  );

  app.post<{ Params: { id: string; ideaId: string } }>(
    "/api/projects/:id/ideas/:ideaId/keyframes/to-canvas",
    async (req) => {
      const BodySchema = z.object({
        expectedRevision: z.number().int().min(1),
        episodeId: z.string().optional(),
        shotIds: z.array(z.string().min(1)).optional(),
        updatedBy: z.string().optional(),
      });
      const body = BodySchema.parse(req.body);
      return productionService.exportKeyframesToCanvas(req.params.id, req.params.ideaId, body);
    }
  );

  // === Pillar 2：多段 Clip 一鍵串片匯出完整單集 MP4 ===
  app.get<{ Params: { id: string } }>("/api/projects/:id/assemblies", async (req) => {
    const assemblies = await productionService.listAssemblies(req.params.id);
    return { assemblies };
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/assemblies", async (req, reply) => {
    const body = AssembleEpisodeRequestSchema.parse(req.body);
    const assembly = await productionService.assembleEpisodeVideo(req.params.id, body);
    return reply.code(201).send(assembly);
  });

  app.delete<{ Params: { id: string; assemblyId: string } }>(
    "/api/projects/:id/assemblies/:assemblyId",
    async (req) => {
      const assemblies = await productionService.deleteAssembly(
        req.params.id,
        req.params.assemblyId
      );
      return { assemblies };
    }
  );

  // === Pillar 3：Renoise 角色／產品庫與雙庫合圖減負 ===
  app.get<{
    Querystring: { kind?: string; query?: string; limit?: string };
  }>("/api/renoise/subjects", async (req) => {
    const kind = req.query.kind ? RenoiseSubjectKindSchema.parse(req.query.kind) : undefined;
    const limitNum = req.query.limit ? Number.parseInt(req.query.limit, 10) : undefined;
    const limit =
      typeof limitNum === "number" && Number.isFinite(limitNum) && limitNum > 0
        ? Math.min(20, limitNum)
        : undefined;
    return productionService.listRenoiseSubjects({
      kind,
      query: req.query.query,
      limit,
    });
  });

  app.post("/api/renoise/subjects", async (req, reply) => {
    const BodySchema = z.object({
      subjects: z.array(z.record(z.string(), z.unknown())).min(1, "至少需提供 1 筆項目"),
    });
    const body = BodySchema.parse(req.body);
    const res = await productionService.mutateRenoiseSubjects(body.subjects);
    return reply.code(201).send(res);
  });

  app.get<{ Params: { materialRef: string } }>(
    "/api/renoise/material-thumb/:materialRef",
    async (req, reply) => {
      let decoded: string;
      try {
        decoded = decodeURIComponent(req.params.materialRef || "");
      } catch {
        throw new StudioError("VALIDATION_ERROR", "無效的 materialRef URL 編碼", 400);
      }
      const { filePath, contentType } =
        await productionService.getOrCacheRenoiseMaterialThumb(decoded);
      const stat = await fsp.stat(filePath);
      reply.header("Content-Type", contentType);
      reply.header("Content-Length", stat.size);
      reply.header("Cache-Control", "public, max-age=86400");
      return reply.send(fs.createReadStream(filePath));
    }
  );

  app.get<{ Params: { id: string } }>(
    "/api/projects/:id/production/composites",
    async (req) => {
      const composites = await productionService.listComposites(req.params.id);
      return { composites };
    }
  );

  app.post<{ Params: { id: string } }>(
    "/api/projects/:id/production/composite/quote",
    async (req) => {
      const body = CompositeQuoteRequestSchema.parse(req.body);
      return productionService.quoteComposite(req.params.id, body);
    }
  );

  app.post<{ Params: { id: string } }>(
    "/api/projects/:id/production/composite/run",
    async (req, reply) => {
      const body = CompositeRunRequestSchema.parse(req.body);
      const res = await productionService.runComposite(req.params.id, body);
      return reply.code(201).send(res);
    }
  );
}
