<!-- SyncTutorialDialog.vue — 云端同步接入教程：独立弹窗，分步骤图文指引 -->
<template>
  <el-dialog v-model="isShow" :title="title" width="720px" append-to-body class="sync-tutorial-dialog">
    <div v-if="steps.length" class="tutorial-body">
      <ol class="tutorial-steps">
        <li v-for="(step, idx) in steps" :key="idx" class="tutorial-step">
          <div class="tutorial-step__text">{{ step }}</div>
          <div v-if="imagesFor(idx).length" class="tutorial-step__images">
            <figure v-for="(img, i) in imagesFor(idx)" :key="i" class="tutorial-figure">
              <el-image
                :src="img.src"
                :alt="img.caption"
                :preview-src-list="[img.src]"
                fit="contain"
                class="tutorial-figure__img"
                hide-on-click-modal
              />
              <figcaption>{{ img.caption }}</figcaption>
            </figure>
          </div>
        </li>
      </ol>
      <p v-if="note" class="tutorial-note">{{ note }}</p>
    </div>
    <div v-else class="tutorial-empty">{{ $t('sync.tutorialEmpty') }}</div>

    <template #footer>
      <el-button @click="isShow = false">{{ $t('common.close') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';

const { t } = useI18n({ useScope: 'global' });

const props = defineProps({
  provider: { type: String, default: '' },
});

const isShow = defineModel('show', { type: Boolean, default: false });

const HELP_KEY = {
  turso: 'sync.helpTurso',
  cloudflare: 'sync.helpCloudflare',
  supabase: 'sync.helpSupabase',
  http: 'sync.helpHttp',
};

const title = computed(() => {
  const label = { turso: 'Turso', cloudflare: 'Cloudflare D1', supabase: 'Supabase', http: 'HTTP 网关' }[props.provider];
  return `${t('sync.tutorialTitle')}${label ? ' · ' + label : ''}`;
});

// 教程图片：step 为 0 起始的步骤序号；无对应步骤图时为空数组
const TUTORIAL_IMAGES = {
  cloudflare: [
    { step: 0, src: '/cloud-backup/d1-account-id.jpg', caption: t('sync.imgD1AccountId') },
    { step: 3, src: '/cloud-backup/d1-token-permissions.jpg', caption: t('sync.imgD1TokenPerm') },
    { step: 3, src: '/cloud-backup/d1-token-presets.jpg', caption: t('sync.imgD1TokenPresets') },
  ],
  supabase: [
    { step: 0, src: '/cloud-backup/supabase-create-org.jpg', caption: t('sync.imgSbCreateOrg') },
    { step: 1, src: '/cloud-backup/supabase-project-home.jpg', caption: t('sync.imgSbProjectHome') },
    { step: 4, src: '/cloud-backup/supabase-secret-key.jpg', caption: t('sync.imgSbApiKeys') },
  ],
  turso: [],
  http: [],
};

const steps = computed(() => {
  const key = HELP_KEY[props.provider];
  if (!key) return [];
  const raw = t(key);
  return raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/^\d+\.\s*/, ''));
});

const note = computed(() => {
  const key = HELP_KEY[props.provider];
  if (!key) return '';
  const lines = t(key).split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.filter((l) => l.startsWith('注意') || l.startsWith('Note')).join(' ');
});

const imagesFor = (idx) => (TUTORIAL_IMAGES[props.provider] || []).filter((img) => img.step === idx);
</script>

<style scoped>
.tutorial-body { max-height: 66vh; overflow-y: auto; padding-right: 4px; }
.tutorial-steps { margin: 0; padding-left: 20px; }
.tutorial-step { margin-bottom: 14px; }
.tutorial-step__text { font-size: 13px; line-height: 1.7; color: var(--text-secondary); }
.tutorial-step__images { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 8px; }
.tutorial-figure { margin: 0; }
.tutorial-figure img,
.tutorial-figure__img { display: block; width: 300px; max-width: 100%; height: 190px; border-radius: 6px; border: 1px solid var(--border); cursor: zoom-in; }
.tutorial-figure figcaption { margin-top: 4px; font-size: 12px; color: var(--text-tertiary); line-height: 1.5; }
.tutorial-note { margin-top: 12px; font-size: 12px; line-height: 1.7; color: var(--el-color-warning); white-space: pre-line; }
.tutorial-empty { font-size: 13px; color: var(--text-tertiary); padding: 24px 0; text-align: center; }
</style>
