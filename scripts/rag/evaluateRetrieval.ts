/**
 * Phase 4.3.4 / 4.3.5 — Retrieval evaluation CLI (reviewed fixtures + Hit@k / MRR).
 *
 * Default mode is offline-prepare (no remote AI/Vectorize).
 * Live evaluation requires explicit authorization gates and is operator-run only.
 *
 * Manual live example (operator-run only):
 *   RAG_RETRIEVAL_EVAL_LIVE=true RAG_CORPUS_INGEST_AUTHORIZED=true CLOUDFLARE_REMOTE_AI=true \
 *     npm run rag:eval -- --live
 *
 * Phase 4.3.5 lightweight rerank (same gates; no re-ingest):
 *   RAG_RETRIEVAL_EVAL_LIVE=true RAG_CORPUS_INGEST_AUTHORIZED=true CLOUDFLARE_REMOTE_AI=true \
 *     npm run rag:eval -- --live --rerank
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_RETRIEVAL_EVAL_FIXTURES_PATH,
  DEFAULT_RETRIEVAL_EVAL_REPORT_PATH,
} from './constants'
import { buildRagPlatformProxyOptions } from './platformProxyConfig'
import { createChunkContentStore } from '../../worker/services/chunkContentStore'
import { createEmbeddingService } from '../../worker/services/embeddingService'
import {
  buildOfflineRetrievalPrepareReport,
  parseRetrievalEvalFixtures,
  runRetrievalEvaluation,
  type RetrievalEvalReport,
} from '../../worker/services/retrievalEvalService'
import { createVectorStoreService } from '../../worker/services/vectorStoreService'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function resolveFromRoot(relativePath: string): string {
  return path.resolve(PROJECT_ROOT, relativePath)
}

async function loadFixtures(filePath: string) {
  const raw = await readFile(filePath, 'utf8')
  return parseRetrievalEvalFixtures(JSON.parse(raw) as unknown)
}

function summarizeReport(report: RetrievalEvalReport) {
  return {
    phase: report.phase,
    mode: report.mode,
    namespace: report.namespace,
    ingestionStatus: report.ingestionStatus,
    semanticEvaluationStatus: report.semanticEvaluationStatus,
    rerankEnabled: report.rerankEnabled,
    metrics: report.metrics,
    baselineMetrics: report.baselineMetrics,
    queries: report.queries.map((query) => ({
      id: query.id,
      hitAt1: query.hitAt1,
      hitAt3: query.hitAt3,
      hitAt5: query.hitAt5,
      mrr: query.mrr,
      latencyMs: query.latencyMs,
      falsePositiveAt1: query.falsePositiveAt1,
      falseNegativeAt5: query.falseNegativeAt5,
      passed: query.passed,
      ranked: query.ranked.map((hit) => ({
        rank: hit.rank,
        vectorId: hit.vectorId,
        chunkId: hit.chunkId,
        score: hit.score,
        vectorScore: hit.vectorScore,
        originalRank: hit.originalRank,
        rerankScore: hit.rerankScore,
        matchedPhrases: hit.matchedPhrases,
        category: hit.category,
        isRelevant: hit.isRelevant,
        isKnownIrrelevant: hit.isKnownIrrelevant,
        d1Found: hit.d1Found,
        answerBearingHits: hit.answerBearingHits,
      })),
    })),
    warnings: report.warnings,
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const live = argv.includes('--live')
  const rerank = argv.includes('--rerank')
  const fixturesPath = resolveFromRoot(DEFAULT_RETRIEVAL_EVAL_FIXTURES_PATH)
  const reportPath = resolveFromRoot(DEFAULT_RETRIEVAL_EVAL_REPORT_PATH)

  console.log(
    JSON.stringify(
      {
        phase: rerank ? '4.3.5' : '4.3.4',
        modeRequested: live ? 'live' : 'offline-prepare',
        rerankRequested: rerank,
        fixturesPath: DEFAULT_RETRIEVAL_EVAL_FIXTURES_PATH,
        reportPath: DEFAULT_RETRIEVAL_EVAL_REPORT_PATH,
      },
      null,
      2,
    ),
  )

  const fixtures = await loadFixtures(fixturesPath)

  if (!live) {
    if (rerank) {
      console.warn(
        'Note: --rerank has no effect in offline-prepare; use --live --rerank after authorization.',
      )
    }
    const report = buildOfflineRetrievalPrepareReport(fixtures)
    await mkdir(path.dirname(reportPath), { recursive: true })
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    console.log(JSON.stringify(summarizeReport(report), null, 2))
    return
  }

  if (process.env.RAG_RETRIEVAL_EVAL_LIVE !== 'true') {
    throw new Error(
      'Refusing live retrieval evaluation. Set RAG_RETRIEVAL_EVAL_LIVE=true after explicit approval.',
    )
  }
  if (process.env.RAG_CORPUS_INGEST_AUTHORIZED !== 'true') {
    throw new Error(
      'Refusing live retrieval evaluation against the official corpus. Set RAG_CORPUS_INGEST_AUTHORIZED=true.',
    )
  }
  if (String(process.env.AI_INFERENCE_ENABLED ?? '').toLowerCase() === 'true') {
    throw new Error(
      'Refusing retrieval eval while AI_INFERENCE_ENABLED=true. Keep production chat inference disabled.',
    )
  }
  if (process.env.CLOUDFLARE_REMOTE_AI !== 'true') {
    throw new Error(
      'Live retrieval eval requires CLOUDFLARE_REMOTE_AI=true so AI/VECTORIZE remote bindings are enabled.',
    )
  }

  const { getPlatformProxy } = await import('wrangler')
  const proxy = await getPlatformProxy(
    buildRagPlatformProxyOptions('live-remote-ai-vectorize'),
  )
  const env = proxy.env as unknown as Env

  try {
    const report = await runRetrievalEvaluation({
      fixtures,
      embeddingService: createEmbeddingService(env.AI),
      vectorStoreService: createVectorStoreService(env.VECTORIZE),
      chunkContentStore: createChunkContentStore(env.DB),
      mode: 'live',
      rerank,
    })

    await mkdir(path.dirname(reportPath), { recursive: true })
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    console.log(JSON.stringify(summarizeReport(report), null, 2))

    if (report.semanticEvaluationStatus !== 'passed') {
      process.exitCode = 1
    }
  } finally {
    await proxy.dispose()
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectRun) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
