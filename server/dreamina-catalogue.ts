/* Seedream and GPT Image from the person's own Dreamina account as ordinary catalogue models, so every image model
   picker in every workspace lists them. Private to this computer: only with CREATIVEFIELD_DREAMINA_MODELS=1 (.env).
   A POST /runs for one of them is answered here by the Dreamina service (CLI, the person's own credits), filed
   under the chat thread like any other run and keeps the catalogue id, so it is named and recreated as that model;
   the route never reaches a ComfyUI worker. */
import type {FastifyInstance} from 'fastify';
import type {Pool} from 'pg';
import type {CapabilityManifestV2, Control, Port} from '../src/capabilities/types';
import {member} from './auth';
import {DREAMINA_IMAGE_MODELS, DREAMINA_MAX_CEILING, DREAMINA_RATIOS, DREAMINA_RESOLUTIONS, type DreaminaImageModel} from './dreamina-native';
import type {DreaminaImageService} from './dreamina-images';

/** Catalogue id -> Dreamina model. */
export const DREAMINA_MENU: Record<string, DreaminaImageModel> = {
  'dreamina-seedream-5-5': 'seedream_5.5',
  'dreamina-seedream-5-0-pro': 'seedream_5.0_pro',
  'dreamina-gpt-image-2': 'gpt_image_2',
};
export const dreaminaModelsEnabled = (env: NodeJS.ProcessEnv = process.env) => env.CREATIVEFIELD_DREAMINA_MODELS === '1';

/** The picture roles a screen may send, in the order Dreamina receives them. */
const PICTURE_ROLES = ['source_image', 'reference_image', 'reference_image_2', 'reference_image_3', 'reference_image_4', 'reference_image_5'];
const DREAMINA_ROLES = ['reference_image', 'reference_image_2', 'reference_image_3', 'reference_image_4', 'reference_image_5', 'reference_image_6'];
const picture = (id: string, label: string): Port => ({id, label, type: 'image', required: false});

export function dreaminaManifest(id: string): CapabilityManifestV2 {
  const model = DREAMINA_IMAGE_MODELS[DREAMINA_MENU[id]];
  const controls: Control[] = [
    {id: 'prompt', label: 'Prompt', type: 'string', default: '', apiField: 'prompt'},
    {id: 'aspect_ratio', label: 'Shape', type: 'select', options: [...DREAMINA_RATIOS], default: '16:9', apiField: 'aspect_ratio'},
    {id: 'resolution', label: 'Size', type: 'select', options: [...DREAMINA_RESOLUTIONS], default: '2K', apiField: 'resolution'},
  ];
  return {
    schemaVersion: 2, id, version: '1.0.0', title: `${model.title} text to image`, category: 'image',
    description: `${model.title} through your own Dreamina account. Charged to your Dreamina credits.`,
    inputs: [picture('source_image', 'Your image'), ...PICTURE_ROLES.slice(1).map((role, n) => picture(role, n ? `Reference ${n + 1}` : 'Reference'))],
    outputs: [{id: 'output', label: 'Result', type: 'image', required: true}],
    controls, presets: [],
    /* Joins the image pickers after the local models; the Create task's own candidate list never picks it by itself. */
    role: {tool: 'create', task: 'image.create', option: 'dreamina', rank: 9, order: 10, label: model.title},
    routes: [{id: 'local', execution: 'direct_provider', provider: 'dreamina', upstreamProviders: [], implementation: 'implemented', requirements: [],
      evidence: ['Dreamina Canvas CLI image route (server/dreamina-native.ts), private to this computer.']}],
    coverage: {local: 'planned', hosted: 'implemented'}, licenses: {software: 'Provider API', weights: []},
    sources: [{url: 'https://dreamina.capcut.com', observedAt: '2026-12-04', kind: 'implementation'}], tickets: [], audioPolicies: ['mute'],
  };
}
export const dreaminaBundles = (env: NodeJS.ProcessEnv = process.env) => dreaminaModelsEnabled(env) ? Object.keys(DREAMINA_MENU).map(id => ({manifest: dreaminaManifest(id)})) : [];

type RunBody = {capabilityId?: string; projectId?: string; idempotencyKey?: string; threadId?: string; inputs?: Record<string, string>; controls?: Record<string, unknown>};

/** Answers POST /runs for the Dreamina models with the Dreamina service; every other run goes on to the run admission. */
export function dreaminaRunsHook(app: FastifyInstance, pool: Pool, service: DreaminaImageService) {
  app.addHook('preHandler', async (request, reply) => {
    if (request.method !== 'POST' || request.routeOptions.url !== '/api/v1/workspaces/:workspaceId/runs') return;
    const body = (request.body ?? {}) as RunBody, model = body.capabilityId ? DREAMINA_MENU[body.capabilityId] : undefined;
    if (!model) return;
    const {workspaceId} = request.params as {workspaceId: string}, user = await member(pool, request, workspaceId, 'creator');
    const pictures = PICTURE_ROLES.map(role => body.inputs?.[role]).filter((id): id is string => !!id);
    const controls = body.controls ?? {};
    const run = await service.submit(workspaceId, user.id, {
      projectId: body.projectId, idempotencyKey: body.idempotencyKey, model,
      aspectRatio: controls.aspect_ratio ?? '16:9', resolution: controls.resolution ?? '2K', prompt: String(controls.prompt ?? ''),
      inputs: Object.fromEntries(pictures.map((id, n) => [DREAMINA_ROLES[n], id])),
      consent: {credits: true, ceiling: DREAMINA_MAX_CEILING}, ...(body.threadId ? {threadId: body.threadId} : {}),
    }, body.capabilityId);
    return reply.send(run);
  });
}
