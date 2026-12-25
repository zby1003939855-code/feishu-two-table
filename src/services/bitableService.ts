import {
  bitable,
  dashboard,
  DashboardState,
  FieldType,
  IBase,
  IFieldMeta,
  ITable,
  OperationType,
  PermissionEntity,
  workspace
} from '@lark-base-open/js-sdk';
import {
  BaseOption,
  ColumnDisplayConfig,
  FieldOption,
  GenericRecord,
  SelectOptionItem,
  TableOption,
  UniversalTwoTableConfig,
  UserItem,
  WorkspacePermissions
} from '../types';
import { extractRecordIds, extractText, formatFieldValue, parseDateToMs } from '../utils/format';

const STORAGE_KEY = 'feishu_universal_two_table_v2';

// Editable Feishu field types supported by the dynamic Add modal
export const EDITABLE_FIELD_TYPES = new Set<number>([
  FieldType.Text, // 1
  FieldType.Number, // 2
  FieldType.SingleSelect, // 3
  FieldType.MultiSelect, // 4
  FieldType.DateTime, // 5
  FieldType.Checkbox, // 7
  FieldType.User, // 11
  FieldType.Phone, // 13
  FieldType.Url // 15
]);

export const LINK_FIELD_TYPES = new Set<number>([
  FieldType.SingleLink, // 18
  FieldType.DuplexLink // 21
]);

export interface LoadedWorkspace {
  isMock: boolean;
  isAppMode: boolean;
  loadError?: string;
  dashboardState: DashboardState;
  bases: BaseOption[];
  tables: TableOption[];
  masterFields: FieldOption[];
  detailFields: FieldOption[];
  config: UniversalTwoTableConfig;
  masterRecords: GenericRecord[];
  detailById: Record<string, GenericRecord>;
  allDetailRecords: GenericRecord[];
  knownUsers: UserItem[];
  permissions: WorkspacePermissions;
}

let activeBaseInstance: IBase | null = null;
let activeDashboardInstance: typeof dashboard = dashboard;
let activeBaseToken: string = '';

function isInsideFeishuHost(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.parent !== window) return true;
  } catch {
    return true;
  }
  return /isCreate|isConfig|isFullScreen|widgetId|feishu|lark/i.test(window.location.href);
}

export function loadSavedConfig(): Partial<UniversalTwoTableConfig> | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveLocalConfig(cfg: UniversalTwoTableConfig) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota
  }
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label = 'TIMEOUT'): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(label)), ms))
  ]);
}

export async function saveFeishuDashboardConfig(
  cfg: UniversalTwoTableConfig,
  primaryFieldId?: string
): Promise<{ ok: boolean; method?: string; error?: string }> {
  saveLocalConfig(cfg);
  const effectiveBaseToken = cfg.baseToken || activeBaseToken || '';
  const serializedCfg = JSON.stringify({
    ...cfg,
    configVersion: 2,
    baseToken: effectiveBaseToken || undefined
  });
  const cleanCustomConfig: Record<string, string> = {
    v: '2',
    baseToken: effectiveBaseToken,
    masterTableId: cfg.masterTableId || '',
    detailTableId: cfg.detailTableId || '',
    cfg: serializedCfg
  };

  let workspaceDashboard: any = null;
  if (effectiveBaseToken) {
    try {
      const appCtx = await withTimeout(workspace.getBitable(effectiveBaseToken), 6000, 'GET_BITABLE_TIMEOUT');
      if (appCtx?.dashboard) {
        workspaceDashboard = appCtx.dashboard;
        activeDashboardInstance = appCtx.dashboard;
      }
    } catch {
      // ignore
    }
  }
  if (!workspaceDashboard && activeDashboardInstance && activeDashboardInstance !== dashboard) {
    workspaceDashboard = activeDashboardInstance;
  }

  const masterCondition: any = {
    tableId: cfg.masterTableId,
    groups: primaryFieldId ? [{ fieldId: primaryFieldId }] : []
  };
  if (effectiveBaseToken) {
    masterCondition.baseToken = effectiveBaseToken;
  }

  const payloadMasterOnly = {
    customConfig: cleanCustomConfig,
    dataConditions: cfg.masterTableId ? [masterCondition] : []
  };
  const payloadEmptyConditions = {
    customConfig: cleanCustomConfig,
    dataConditions: []
  };

  const attempts: Array<{ name: string; target: any; payload: any }> = [];
  if (workspaceDashboard) {
    attempts.push({ name: 'ws.cond', target: workspaceDashboard, payload: payloadMasterOnly });
    attempts.push({ name: 'ws.empty', target: workspaceDashboard, payload: payloadEmptyConditions });
  }
  attempts.push({ name: 'top.cond', target: dashboard, payload: payloadMasterOnly });
  attempts.push({ name: 'top.empty', target: dashboard, payload: payloadEmptyConditions });

  const errors: string[] = [];
  for (const attempt of attempts) {
    try {
      const res = await withTimeout(attempt.target.saveConfig(attempt.payload), 6000, 'SAVE_TIMEOUT');
      if (res === false) {
        errors.push(`${attempt.name}=false`);
        continue;
      }
      return { ok: true, method: attempt.name };
    } catch (err: any) {
      errors.push(`${attempt.name}:${err?.message || String(err)}`);
    }
  }

  console.error('[saveFeishuDashboardConfig] all attempts failed:', errors);
  return { ok: false, error: errors.join(' | ') || '保存未返回成功状态' };
}

export async function notifyRendered(): Promise<void> {
  try {
    await dashboard.setRendered();
  } catch {
    // ignore
  }
  if (activeDashboardInstance && activeDashboardInstance !== dashboard) {
    try {
      await activeDashboardInstance.setRendered();
    } catch {
      // ignore
    }
  }
}

export function subscribeDashboardEvents(onReload: () => void): () => void {
  const unsubs: Array<() => void> = [];
  try {
    const target = activeDashboardInstance || dashboard;
    if (typeof target.onConfigChange === 'function') {
      unsubs.push(target.onConfigChange(() => onReload()));
    }
    if (activeBaseInstance && typeof activeBaseInstance.onPermissionChange === 'function') {
      unsubs.push(activeBaseInstance.onPermissionChange(() => onReload()));
    }
  } catch {
    // ignore
  }
  return () => {
    unsubs.forEach((fn) => {
      try {
        fn();
      } catch {
        // ignore
      }
    });
  };
}

async function fetchAllRecords(table: ITable): Promise<Array<{ recordId: string; fields: Record<string, any> }>> {
  const results: Array<{ recordId: string; fields: Record<string, any> }> = [];
  const seenIds = new Set<string>();
  const usePagedApi = typeof (table as any).getRecordsByPage === 'function';
  let pageToken: any = undefined;
  let guard = 0;

  // Feishu JS SDK getRecords() is deprecated and hard-capped at 200 records total.
  // Use getRecordsByPage({ pageSize: 200, pageToken }) to load all records (up to 50,000 rows).
  while (guard < 250) {
    guard += 1;
    const params: Record<string, any> = { pageSize: 200 };
    if (pageToken !== undefined && pageToken !== null && pageToken !== '') {
      params.pageToken = pageToken;
    }

    const resp: any = usePagedApi
      ? await table.getRecordsByPage(params)
      : await table.getRecords(params);

    const recs = resp?.records || [];
    let addedInPage = 0;
    for (const rec of recs) {
      if (rec?.recordId && !seenIds.has(rec.recordId)) {
        seenIds.add(rec.recordId);
        results.push({ recordId: rec.recordId, fields: rec.fields as Record<string, any> });
        addedInPage += 1;
      }
    }

    const nextToken = resp?.pageToken;
    const hasNextToken = nextToken !== undefined && nextToken !== null && nextToken !== '';
    if (!resp?.hasMore || !hasNextToken || nextToken === pageToken || addedInPage === 0) {
      break;
    }
    pageToken = nextToken;
  }
  return results;
}

export async function fetchMissingDetailRecords(
  config: UniversalTwoTableConfig,
  missingIds: string[],
  detailFields: FieldOption[],
  isMock: boolean
): Promise<Record<string, GenericRecord>> {
  const loaded: Record<string, GenericRecord> = {};
  if (isMock || !config.detailTableId || missingIds.length === 0) return loaded;
  try {
    const base = activeBaseInstance || bitable.base;
    const detailTable = await base.getTableById(config.detailTableId);
    const batch = missingIds.slice(0, 50);
    const settled = await Promise.allSettled(
      batch.map(async (recId) => {
        const raw = await detailTable.getRecordById(recId);
        const fields = (raw?.fields || {}) as Record<string, any>;
        const displayMap: Record<string, string> = {};
        for (const f of detailFields) {
          displayMap[f.id] = formatFieldValue(f, fields[f.id]);
        }
        return {
          recordId: recId,
          fields,
          displayMap,
          linkedIds: []
        } as GenericRecord;
      })
    );
    for (const item of settled) {
      if (item.status === 'fulfilled' && item.value) {
        loaded[item.value.recordId] = item.value;
      }
    }
  } catch (e) {
    console.warn('[fetchMissingDetailRecords] failed:', e);
  }
  return loaded;
}

function mapFieldsMeta(metaList: IFieldMeta[]): FieldOption[] {
  return metaList.map((m) => {
    const prop = (m as any).property ?? null;
    const rawOptions: SelectOptionItem[] = prop?.options || prop?.type?.ui_property?.options || [];
    return {
      id: m.id,
      name: m.name,
      type: m.type,
      isPrimary: Boolean((m as any).isPrimary),
      property: prop,
      options: Array.isArray(rawOptions)
        ? rawOptions.map((o: any) => ({ id: o.id, name: o.name, color: o.color }))
        : []
    };
  });
}

function buildDefaultConfigForTables(
  baseToken: string,
  tables: TableOption[],
  masterTableId: string,
  detailTableId: string,
  masterFields: FieldOption[],
  detailFields: FieldOption[],
  masterLinkFieldId: string,
  detailLinkFieldId: string,
  saved: Partial<UniversalTwoTableConfig>,
  masterChanged: boolean,
  detailChanged: boolean
): UniversalTwoTableConfig {
  const masterTableName = tables.find((t) => t.id === masterTableId)?.name || '主表';
  const detailTableName = tables.find((t) => t.id === detailTableId)?.name || '附表';

  const masterFieldIds = new Set(masterFields.map((f) => f.id));
  const detailFieldIds = new Set(detailFields.map((f) => f.id));

  const nonLinkMaster = masterFields.filter((f) => !LINK_FIELD_TYPES.has(f.type));
  const nonLinkDetail = detailFields.filter((f) => !LINK_FIELD_TYPES.has(f.type));

  // Master columns
  let masterColumns: ColumnDisplayConfig[] = [];
  if (!masterChanged && Array.isArray(saved.masterColumns) && saved.masterColumns.length > 0) {
    masterColumns = saved.masterColumns.filter((c) => masterFieldIds.has(c.fieldId));
  }
  if (masterColumns.length === 0) {
    masterColumns = nonLinkMaster.slice(0, 6).map((f) => ({ fieldId: f.id, alias: '' }));
  }

  const masterTitleFieldId =
    !masterChanged && saved.masterTitleFieldId && masterFieldIds.has(saved.masterTitleFieldId)
      ? saved.masterTitleFieldId
      : nonLinkMaster.find((f) => f.type === FieldType.Text)?.id || nonLinkMaster[0]?.id || '';

  const masterSubFieldId =
    !masterChanged && saved.masterSubFieldId !== undefined && (!saved.masterSubFieldId || masterFieldIds.has(saved.masterSubFieldId))
      ? saved.masterSubFieldId
      : nonLinkMaster.find((f) => f.id !== masterTitleFieldId)?.id || '';

  // Detail card fields
  const detailTitleFieldId =
    !detailChanged && saved.detailTitleFieldId && detailFieldIds.has(saved.detailTitleFieldId)
      ? saved.detailTitleFieldId
      : nonLinkDetail.find((f) => f.type === FieldType.User || f.type === FieldType.Text)?.id ||
        nonLinkDetail[0]?.id ||
        '';

  const detailTagFieldId =
    !detailChanged && saved.detailTagFieldId !== undefined && (!saved.detailTagFieldId || detailFieldIds.has(saved.detailTagFieldId))
      ? saved.detailTagFieldId
      : nonLinkDetail.find(
          (f) => f.id !== detailTitleFieldId && (f.type === FieldType.SingleSelect || f.type === FieldType.Formula)
        )?.id || '';

  const detailCheckboxFieldId =
    !detailChanged &&
    saved.detailCheckboxFieldId !== undefined &&
    (!saved.detailCheckboxFieldId || detailFieldIds.has(saved.detailCheckboxFieldId))
      ? saved.detailCheckboxFieldId
      : nonLinkDetail.find((f) => f.type === FieldType.Checkbox)?.id || '';

  let detailFieldsConfig: ColumnDisplayConfig[] = [];
  if (!detailChanged && Array.isArray(saved.detailFields) && saved.detailFields.length > 0) {
    detailFieldsConfig = saved.detailFields.filter((c) => detailFieldIds.has(c.fieldId));
  }
  if (detailFieldsConfig.length === 0) {
    detailFieldsConfig = nonLinkDetail
      .filter(
        (f) => f.id !== detailTitleFieldId && f.id !== detailTagFieldId && f.id !== detailCheckboxFieldId
      )
      .slice(0, 8)
      .map((f) => ({ fieldId: f.id, alias: '' }));
  }

  // Add form editable fields
  const editableDetail = nonLinkDetail.filter((f) => EDITABLE_FIELD_TYPES.has(f.type));
  let addFormFieldIds: string[] = [];
  if (!detailChanged && Array.isArray(saved.addFormFieldIds) && saved.addFormFieldIds.length > 0) {
    addFormFieldIds = saved.addFormFieldIds.filter((id) => detailFieldIds.has(id));
  }
  if (addFormFieldIds.length === 0) {
    addFormFieldIds = editableDetail.slice(0, 6).map((f) => f.id);
  }

  // Search fields
  let searchFieldIds: string[] = [];
  if (!masterChanged && Array.isArray(saved.searchFieldIds)) {
    searchFieldIds = saved.searchFieldIds.filter((id) => masterFieldIds.has(id));
  } else {
    searchFieldIds = nonLinkMaster
      .filter((f) => f.type === FieldType.Text || f.type === FieldType.Lookup || f.type === FieldType.AutoNumber)
      .slice(0, 2)
      .map((f) => f.id);
    if (searchFieldIds.length === 0 && nonLinkMaster[0]) searchFieldIds = [nonLinkMaster[0].id];
  }

  let detailSearchFieldIds: string[] = [];
  if (!detailChanged && Array.isArray(saved.detailSearchFieldIds)) {
    detailSearchFieldIds = saved.detailSearchFieldIds.filter((id) => detailFieldIds.has(id));
  }

  // Filter dropdown fields
  let filterFieldIds: string[] = [];
  if (!masterChanged && Array.isArray(saved.filterFieldIds)) {
    filterFieldIds = saved.filterFieldIds.filter((id) => masterFieldIds.has(id));
  } else {
    filterFieldIds = nonLinkMaster
      .filter((f) => f.type === FieldType.SingleSelect || f.type === FieldType.MultiSelect)
      .slice(0, 2)
      .map((f) => f.id);
  }

  return {
    configVersion: 2,
    baseToken: baseToken || undefined,
    masterTableId,
    detailTableId,
    masterLinkFieldId,
    detailLinkFieldId,
    masterTitle: !masterChanged && saved.masterTitle ? saved.masterTitle : masterTableName,
    masterSubtitle: !masterChanged && saved.masterSubtitle !== undefined ? saved.masterSubtitle : '',
    detailTitle: !detailChanged && saved.detailTitle ? saved.detailTitle : detailTableName,
    enableAddDetail: saved.enableAddDetail !== undefined ? saved.enableAddDetail : true,
    addButtonText: !detailChanged && saved.addButtonText ? saved.addButtonText : `新增${detailTableName}`,
    masterColumns,
    masterTitleFieldId,
    masterSubFieldId,
    detailTitleFieldId,
    detailTagFieldId,
    detailCheckboxFieldId,
    detailFields: detailFieldsConfig,
    detailPanelWidth: saved.detailPanelWidth || 390,
    detailGridColumns: saved.detailGridColumns || 4,
    masterColumnWidths: !masterChanged && saved.masterColumnWidths ? saved.masterColumnWidths : {},
    addFormFieldIds,
    enableEditDetail: saved.enableEditDetail !== undefined ? saved.enableEditDetail : true,
    editableDetailFieldIds:
      !detailChanged && Array.isArray(saved.editableDetailFieldIds)
        ? saved.editableDetailFieldIds.filter((id) => detailFieldIds.has(id))
        : addFormFieldIds,
    searchFieldIds,
    searchPlaceholder: !masterChanged && saved.searchPlaceholder ? saved.searchPlaceholder : '',
    detailSearchFieldIds,
    detailSearchPlaceholder: !detailChanged && saved.detailSearchPlaceholder ? saved.detailSearchPlaceholder : '',
    filterFieldIds,
    enableLinkedFilter: saved.enableLinkedFilter !== undefined ? saved.enableLinkedFilter : true,
    linkedFilterLabel: saved.linkedFilterLabel || `关联${detailTableName}`
  };
}

export async function detectAndLoadWorkspace(
  overrideConfig?: Partial<UniversalTwoTableConfig>,
  options?: { masterChanged?: boolean; detailChanged?: boolean }
): Promise<LoadedWorkspace> {
  const dashState: DashboardState = dashboard?.state || DashboardState.View;
  const inFeishu = isInsideFeishuHost();

  try {
    // 1. Read persisted Feishu App/Dashboard config FIRST (especially critical in View mode!)
    let remoteCustomConfig: Partial<UniversalTwoTableConfig> = {};
    let dcBaseToken = '';
    let dcTableId = '';

    try {
      if (dashState !== DashboardState.Create) {
        const dc = await withTimeout(dashboard.getConfig(), 8000, 'GET_CONFIG_TIMEOUT');
        if (dc?.customConfig && typeof dc.customConfig === 'object') {
          const rawCc = dc.customConfig as Record<string, any>;
          if (typeof rawCc.cfg === 'string') {
            try {
              remoteCustomConfig = JSON.parse(rawCc.cfg) as Partial<UniversalTwoTableConfig>;
            } catch {
              remoteCustomConfig = rawCc as Partial<UniversalTwoTableConfig>;
            }
          } else {
            remoteCustomConfig = rawCc as Partial<UniversalTwoTableConfig>;
          }
          if (!remoteCustomConfig.baseToken && typeof rawCc.baseToken === 'string' && rawCc.baseToken) {
            remoteCustomConfig = { ...remoteCustomConfig, baseToken: rawCc.baseToken };
          }
        }
        const dcList = Array.isArray(dc?.dataConditions)
          ? dc.dataConditions
          : dc?.dataConditions
            ? [dc.dataConditions]
            : [];
        dcBaseToken = (dcList[0] as any)?.baseToken || '';
        dcTableId = (dcList[0] as any)?.tableId || '';
      }
    } catch (e) {
      console.warn('[detectAndLoadWorkspace] dashboard.getConfig skipped/failed:', e);
    }

    const hasRemote = Boolean(remoteCustomConfig && (remoteCustomConfig.masterTableId || remoteCustomConfig.baseToken));
    const useLocalFallback =
      dashState !== DashboardState.Create && !hasRemote && !overrideConfig?.baseToken;
    const localSaved = useLocalFallback ? loadSavedConfig() || {} : {};
    const saved: Partial<UniversalTwoTableConfig> = {
      ...localSaved,
      ...remoteCustomConfig,
      ...(overrideConfig || {})
    };
    if (!saved.baseToken && dcBaseToken) {
      saved.baseToken = dcBaseToken;
    }
    if (!saved.masterTableId && dcTableId) {
      saved.masterTableId = dcTableId;
    }

    // 2. Resolve App Mode base context DIRECTLY via workspace.getBitable(baseToken) when baseToken is known,
    //    WITHOUT blocking on workspace.getBaseList({}) (which may be restricted or slow in View mode!)
    let isAppMode = false;
    let bases: BaseOption[] = [];
    let currentBase: IBase = bitable.base;
    let selectedBaseToken = saved.baseToken || '';

    const loadBaseList = async () => {
      try {
        const baseListRes = await withTimeout(workspace.getBaseList({}), 5000, 'GET_BASE_LIST_TIMEOUT');
        if (baseListRes?.base_list?.length) {
          isAppMode = true;
          bases = baseListRes.base_list.map((b) => ({
            token: b.token,
            name: b.name || b.token
          }));
        }
      } catch (e) {
        console.warn('[detectAndLoadWorkspace] workspace.getBaseList failed:', e);
      }
    };

    // If we don't have a baseToken yet, OR we are in Create/Config mode (need base selector), fetch base list
    if (!selectedBaseToken || dashState === DashboardState.Create || dashState === DashboardState.Config) {
      await loadBaseList();
      if (!selectedBaseToken && bases.length > 0) {
        selectedBaseToken = bases[0].token;
      } else if (selectedBaseToken && bases.length > 0 && !bases.some((b) => b.token === selectedBaseToken)) {
        // Keep selectedBaseToken if user passed one, or fallback if invalid
        bases = [{ token: selectedBaseToken, name: selectedBaseToken }, ...bases];
      }
    }

    if (selectedBaseToken) {
      try {
        const appCtx = await withTimeout(workspace.getBitable(selectedBaseToken), 10000, 'GET_BITABLE_TIMEOUT');
        if (appCtx?.base) {
          isAppMode = true;
          currentBase = appCtx.base;
          activeBaseToken = selectedBaseToken;
        }
        if (appCtx?.dashboard) {
          activeDashboardInstance = appCtx.dashboard;
        }
      } catch (e) {
        console.warn('[detectAndLoadWorkspace] workspace.getBitable failed:', e);
        // If baseToken failed in Create/Config and we have other bases, try bases[0]
        if (bases.length > 0 && bases[0].token !== selectedBaseToken) {
          selectedBaseToken = bases[0].token;
          const retryCtx = await withTimeout(workspace.getBitable(selectedBaseToken), 10000, 'GET_BITABLE_RETRY_TIMEOUT');
          if (retryCtx?.base) {
            isAppMode = true;
            currentBase = retryCtx.base;
            activeBaseToken = selectedBaseToken;
          }
          if (retryCtx?.dashboard) {
            activeDashboardInstance = retryCtx.dashboard;
          }
        }
      }
    }

    activeBaseInstance = currentBase;

    let tables: TableOption[] = [];
    const needTableList =
      dashState === DashboardState.Create ||
      dashState === DashboardState.Config ||
      !saved.masterTableId;

    if (needTableList) {
      try {
        const tableMetaList = await withTimeout(currentBase.getTableMetaList(), 10000, 'GET_TABLES_TIMEOUT');
        tables = tableMetaList.map((t) => ({ id: t.id, name: t.name }));
      } catch (e: any) {
        if (currentBase !== bitable.base) {
          try {
            const fallbackMeta = await withTimeout(bitable.base.getTableMetaList(), 10000, 'FALLBACK_TABLES_TIMEOUT');
            currentBase = bitable.base;
            activeBaseInstance = bitable.base;
            tables = fallbackMeta.map((t) => ({ id: t.id, name: t.name }));
          } catch {
            // keep original error handling below
          }
        }
        if (tables.length === 0 && !saved.masterTableId) {
          throw new Error(`[getTableMetaList] ${e?.message || String(e)}`);
        }
        console.warn('[detectAndLoadWorkspace] getTableMetaList skipped in View mode:', e);
      }
    }

    if (tables.length === 0) {
      if (saved.masterTableId) {
        tables.push({ id: saved.masterTableId, name: saved.masterTitle || '主表' });
      }
      if (saved.detailTableId && saved.detailTableId !== saved.masterTableId) {
        tables.push({ id: saved.detailTableId, name: saved.detailTitle || '附表' });
      }
    }

    if (tables.length === 0) {
      throw new Error('当前多维表格中没有可用的数据表');
    }

    const masterTableId =
      saved.masterTableId && tables.some((t) => t.id === saved.masterTableId)
        ? saved.masterTableId
        : tables[0].id;

    let masterTable: ITable;
    let masterFields: FieldOption[];
    try {
      masterTable = await withTimeout(currentBase.getTableById(masterTableId), 10000, 'GET_MASTER_TABLE_TIMEOUT');
      masterFields = mapFieldsMeta(
        await withTimeout(masterTable.getFieldMetaList(), 10000, 'GET_MASTER_FIELDS_TIMEOUT')
      );
    } catch (e: any) {
      throw new Error(`[masterTable:${masterTableId}] ${e?.message || String(e)}`);
    }

    const masterLinkFields = masterFields.filter((f) => LINK_FIELD_TYPES.has(f.type));
    const savedDetailId = !options?.masterChanged ? saved.detailTableId : '';

    // Master relation field can be a Link field OR any free field selected by user
    const savedMasterLinkField =
      !options?.masterChanged && saved.masterLinkFieldId
        ? masterFields.find((f) => f.id === saved.masterLinkFieldId)
        : undefined;

    const autoLinkField =
      (savedDetailId &&
        masterLinkFields.find(
          (f) => f.property?.tableId === savedDetailId || f.property?.table_id === savedDetailId
        )) ||
      masterLinkFields[0];

    const resolvedMasterLinkField = savedMasterLinkField || autoLinkField;
    const isLinkFieldMode = Boolean(
      resolvedMasterLinkField && LINK_FIELD_TYPES.has(resolvedMasterLinkField.type)
    );

    const detailTableId =
      !options?.masterChanged && saved.detailTableId && tables.some((t) => t.id === saved.detailTableId)
        ? saved.detailTableId
        : (isLinkFieldMode && (resolvedMasterLinkField?.property?.tableId || resolvedMasterLinkField?.property?.table_id)) ||
          tables.find((t) => t.id !== masterTableId)?.id ||
          masterTableId;

    // Sync permissions directly from Feishu App / Bitable permission system
    const permissions: WorkspacePermissions = {
      canAddDetail: true,
      canEditDetail: true,
      detailReadable: true
    };
    try {
      if (typeof currentBase.getPermission === 'function' && detailTableId) {
        const [vis, addable, editable] = await Promise.allSettled([
          withTimeout(
            currentBase.getPermission({
              entity: PermissionEntity.Table,
              param: { tableId: detailTableId },
              type: OperationType.Visible
            } as any),
            3000
          ),
          withTimeout(
            currentBase.getPermission({
              entity: PermissionEntity.Record,
              param: { tableId: detailTableId },
              type: OperationType.Addable
            } as any),
            3000
          ),
          withTimeout(
            currentBase.getPermission({
              entity: PermissionEntity.Record,
              param: { tableId: detailTableId },
              type: OperationType.Editable
            } as any),
            3000
          )
        ]);
        if (vis.status === 'fulfilled' && vis.value === false) permissions.detailReadable = false;
        if (addable.status === 'fulfilled' && addable.value === false) permissions.canAddDetail = false;
        if (editable.status === 'fulfilled' && editable.value === false) permissions.canEditDetail = false;
      }
    } catch {
      // ignore if host does not support getPermission
    }

    let detailTable: ITable | null = null;
    let detailFields: FieldOption[] = [];
    if (permissions.detailReadable) {
      try {
        detailTable = await withTimeout(currentBase.getTableById(detailTableId), 10000, 'GET_DETAIL_TABLE_TIMEOUT');
        detailFields = mapFieldsMeta(
          await withTimeout(detailTable.getFieldMetaList(), 10000, 'GET_DETAIL_FIELDS_TIMEOUT')
        );
      } catch (e: any) {
        permissions.detailReadable = false;
        permissions.canAddDetail = false;
        permissions.canEditDetail = false;
        permissions.detailPermissionError = e?.message || '当前账号无附表查看权限';
      }
    } else {
      permissions.canAddDetail = false;
      permissions.canEditDetail = false;
      permissions.detailPermissionError = '当前账号无附表查看权限，请在飞书应用权限中开启';
    }

    const detailPrimaryField = detailFields.find((f) => f.isPrimary) || detailFields[0];

    // Mode A (Link field): detail table ALWAYS matches its first (primary) field
    // Mode B (Free field): user can pick ANY field on detail table to match by equal value
    const detailLinkFieldId = isLinkFieldMode
      ? detailPrimaryField?.id || ''
      : !options?.detailChanged &&
          !options?.masterChanged &&
          saved.detailLinkFieldId &&
          detailFields.some((f) => f.id === saved.detailLinkFieldId)
        ? saved.detailLinkFieldId
        : detailPrimaryField?.id || '';

    const config = buildDefaultConfigForTables(
      selectedBaseToken,
      tables,
      masterTableId,
      detailTableId,
      masterFields,
      detailFields,
      resolvedMasterLinkField?.id || '',
      detailLinkFieldId,
      saved,
      Boolean(options?.masterChanged),
      Boolean(options?.detailChanged)
    );

    let rawMaster: Array<{ recordId: string; fields: Record<string, any> }> = [];
    let rawDetail: Array<{ recordId: string; fields: Record<string, any> }> = [];
    try {
      rawMaster = await fetchAllRecords(masterTable);
    } catch (e: any) {
      throw new Error(`[masterRecords] ${e?.message || String(e)}`);
    }
    if (detailTable && detailTableId !== masterTableId && permissions.detailReadable) {
      try {
        rawDetail = await fetchAllRecords(detailTable);
      } catch (e: any) {
        permissions.detailReadable = false;
        permissions.detailPermissionError = e?.message || '无权读取附表记录';
        rawDetail = [];
      }
    }

    const masterFieldMap = new Map(masterFields.map((f) => [f.id, f]));
    const detailFieldMap = new Map(detailFields.map((f) => [f.id, f]));

    const detailById: Record<string, GenericRecord> = {};
    const detailIdsByMasterId: Record<string, string[]> = {};
    const detailIdsByPrimaryText = new Map<string, string[]>();
    const detailIdsByFreeValue = new Map<string, string[]>();
    const userMap = new Map<string, UserItem>();

    // Find optional back-link field on detail table for DuplexLink mode
    const detailBackLinkFieldId = isLinkFieldMode
      ? resolvedMasterLinkField?.property?.backFieldId ||
        resolvedMasterLinkField?.property?.back_field_id ||
        detailFields.find(
          (f) =>
            LINK_FIELD_TYPES.has(f.type) &&
            (f.property?.tableId === masterTableId || f.property?.table_id === masterTableId)
        )?.id ||
        ''
      : '';

    const addToIndex = (map: Map<string, string[]>, rawText: string, recId: string) => {
      const full = rawText.trim().toLowerCase();
      if (!full) return;
      const push = (k: string) => {
        if (!k) return;
        const arr = map.get(k);
        if (arr) {
          if (!arr.includes(recId)) arr.push(recId);
        } else {
          map.set(k, [recId]);
        }
      };
      push(full);
      if (full.includes(',') || full.includes('，')) {
        full.split(/[,，]/).forEach((part) => push(part.trim()));
      }
    };

    const allDetailRecords: GenericRecord[] = rawDetail.map((rec) => {
      const displayMap: Record<string, string> = {};
      for (const f of detailFields) {
        const v = rec.fields[f.id];
        displayMap[f.id] = formatFieldValue(f, v);
        if (f.type === FieldType.User && v) {
          const arr = Array.isArray(v) ? v : v?.users || [];
          for (const u of arr) {
            if (u?.id && (u?.name || u?.enName) && !userMap.has(u.id)) {
              userMap.set(u.id, { id: u.id, name: u.name || u.enName, enName: u.enName });
            }
          }
        }
      }

      const backLinkedMasterIds = detailBackLinkFieldId
        ? extractRecordIds(rec.fields[detailBackLinkFieldId])
        : [];

      const item: GenericRecord = {
        recordId: rec.recordId,
        fields: rec.fields,
        displayMap,
        linkedIds: backLinkedMasterIds
      };
      detailById[rec.recordId] = item;

      for (const mid of backLinkedMasterIds) {
        if (!detailIdsByMasterId[mid]) detailIdsByMasterId[mid] = [];
        detailIdsByMasterId[mid].push(rec.recordId);
      }

      if (detailPrimaryField) {
        addToIndex(detailIdsByPrimaryText, displayMap[detailPrimaryField.id] || '', rec.recordId);
      }
      if (!isLinkFieldMode && config.detailLinkFieldId) {
        addToIndex(detailIdsByFreeValue, displayMap[config.detailLinkFieldId] || '', rec.recordId);
      }

      return item;
    });

    const masterRecords: GenericRecord[] = rawMaster.map((rec) => {
      const displayMap: Record<string, string> = {};
      for (const f of masterFields) {
        const v = rec.fields[f.id];
        displayMap[f.id] = formatFieldValue(f, v);
        if (f.type === FieldType.User && v) {
          const arr = Array.isArray(v) ? v : v?.users || [];
          for (const u of arr) {
            if (u?.id && (u?.name || u?.enName) && !userMap.has(u.id)) {
              userMap.set(u.id, { id: u.id, name: u.name || u.enName, enName: u.enName });
            }
          }
        }
      }

      let linkedIds: string[] = [];
      if (isLinkFieldMode && config.masterLinkFieldId) {
        const rawLinkVal = rec.fields[config.masterLinkFieldId];
        const fromRecordIds = extractRecordIds(rawLinkVal);
        const fromBackLink = detailIdsByMasterId[rec.recordId] || [];
        // Fallback: match link text tokens against detail table's first (primary) field
        const fromPrimaryText: string[] = [];
        const linkText = extractText(rawLinkVal).trim().toLowerCase();
        if (linkText) {
          const tokens = linkText.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
          for (const tok of tokens) {
            const hits = detailIdsByPrimaryText.get(tok);
            if (hits) fromPrimaryText.push(...hits);
          }
        }
        linkedIds = Array.from(new Set([...fromRecordIds, ...fromBackLink, ...fromPrimaryText]));
      } else if (!isLinkFieldMode && config.masterLinkFieldId && config.detailLinkFieldId) {
        const masterVal = (displayMap[config.masterLinkFieldId] || '').trim().toLowerCase();
        if (masterVal) {
          const matched: string[] = [];
          const direct = detailIdsByFreeValue.get(masterVal);
          if (direct) matched.push(...direct);
          if (masterVal.includes(',') || masterVal.includes('，')) {
            masterVal.split(/[,，]/).forEach((part) => {
              const hits = detailIdsByFreeValue.get(part.trim());
              if (hits) matched.push(...hits);
            });
          }
          linkedIds = Array.from(new Set(matched));
        }
      }

      return {
        recordId: rec.recordId,
        fields: rec.fields,
        displayMap,
        linkedIds
      };
    });

    return {
      isMock: false,
      isAppMode,
      dashboardState: dashState,
      bases,
      tables,
      masterFields,
      detailFields,
      config,
      masterRecords,
      detailById,
      allDetailRecords,
      knownUsers: Array.from(userMap.values()),
      permissions
    };
  } catch (err: any) {
    const errMsg = err?.message || String(err || '加载多维表格数据失败');
    console.error('[detectAndLoadWorkspace] failed:', err);
    if (inFeishu) {
      return buildErrorWorkspace(dashState, errMsg);
    }
    return buildMockWorkspace(dashState);
  }
}

export async function createDynamicDetailRecord(
  config: UniversalTwoTableConfig,
  masterRecord: GenericRecord,
  valuesByFieldId: Record<string, any>,
  masterFields: FieldOption[],
  detailFields: FieldOption[],
  isMock: boolean
): Promise<GenericRecord> {
  const masterRecordId = masterRecord.recordId;
  const fieldMap = new Map(detailFields.map((f) => [f.id, f]));
  const masterLinkField = masterFields.find((f) => f.id === config.masterLinkFieldId);
  const isLinkMode = Boolean(masterLinkField && LINK_FIELD_TYPES.has(masterLinkField.type));

  const fieldsToWrite: Record<string, any> = {};
  const displayMap: Record<string, string> = {};

  // Find back-link field on detail table when in Link mode
  const detailBackLinkField = isLinkMode
    ? detailFields.find(
        (f) =>
          f.id === masterLinkField?.property?.backFieldId ||
          f.id === masterLinkField?.property?.back_field_id ||
          (LINK_FIELD_TYPES.has(f.type) &&
            (f.property?.tableId === config.masterTableId || f.property?.table_id === config.masterTableId))
      )
    : undefined;

  if (isLinkMode && detailBackLinkField) {
    fieldsToWrite[detailBackLinkField.id] = {
      recordIds: [masterRecordId],
      tableId: config.masterTableId
    };
  } else if (!isLinkMode && config.masterLinkFieldId && config.detailLinkFieldId) {
    // Free-field mode: auto-fill detail matching field with master's value if editable and not overridden
    const targetField = fieldMap.get(config.detailLinkFieldId);
    const masterVal = (masterRecord.displayMap[config.masterLinkFieldId] || '').trim();
    if (targetField && masterVal && !valuesByFieldId[config.detailLinkFieldId]) {
      if (targetField.type === FieldType.Text || targetField.type === FieldType.Phone || targetField.type === FieldType.Url) {
        fieldsToWrite[targetField.id] = [{ type: 'text', text: masterVal }];
        displayMap[targetField.id] = masterVal;
      } else if (targetField.type === FieldType.Number && !Number.isNaN(Number(masterVal))) {
        fieldsToWrite[targetField.id] = Number(masterVal);
        displayMap[targetField.id] = masterVal;
      } else if (targetField.type === FieldType.SingleSelect) {
        const opt = (targetField.options || []).find((o) => o.name === masterVal || o.id === masterVal);
        if (opt) {
          fieldsToWrite[targetField.id] = { id: opt.id, text: opt.name };
          displayMap[targetField.id] = opt.name;
        }
      }
    }
  }

  for (const [fieldId, rawVal] of Object.entries(valuesByFieldId)) {
    const field = fieldMap.get(fieldId);
    if (!field) continue;
    if (rawVal === undefined || rawVal === null || rawVal === '') continue;

    if (field.type === FieldType.Text || field.type === FieldType.Phone || field.type === FieldType.Url) {
      const str = String(rawVal).trim();
      if (str) {
        fieldsToWrite[fieldId] = [{ type: 'text', text: str }];
        displayMap[fieldId] = str;
      }
    } else if (field.type === FieldType.Number) {
      const n = Number(rawVal);
      if (!Number.isNaN(n)) {
        fieldsToWrite[fieldId] = n;
        displayMap[fieldId] = String(n);
      }
    } else if (field.type === FieldType.DateTime) {
      const ms = parseDateToMs(String(rawVal));
      if (ms) {
        fieldsToWrite[fieldId] = ms;
        displayMap[fieldId] = formatFieldValue(field, ms);
      }
    } else if (field.type === FieldType.Checkbox) {
      fieldsToWrite[fieldId] = Boolean(rawVal);
      displayMap[fieldId] = rawVal ? '是' : '否';
    } else if (field.type === FieldType.SingleSelect) {
      const opt = (field.options || []).find((o) => o.id === rawVal || o.name === rawVal);
      if (opt) {
        fieldsToWrite[fieldId] = { id: opt.id, text: opt.name };
        displayMap[fieldId] = opt.name;
      }
    } else if (field.type === FieldType.MultiSelect && Array.isArray(rawVal) && rawVal.length > 0) {
      const opts = rawVal
        .map((id) => (field.options || []).find((o) => o.id === id || o.name === id))
        .filter(Boolean) as SelectOptionItem[];
      if (opts.length > 0) {
        fieldsToWrite[fieldId] = opts.map((o) => ({ id: o.id, text: o.name }));
        displayMap[fieldId] = opts.map((o) => o.name).join(', ');
      }
    } else if (field.type === FieldType.User && rawVal?.id) {
      fieldsToWrite[fieldId] = [{ id: rawVal.id }];
      displayMap[fieldId] = rawVal.name || rawVal.id;
    }
  }

  let newRecordId = `mock_${Date.now()}`;
  if (!isMock) {
    const base = activeBaseInstance || bitable.base;
    const detailTable = await base.getTableById(config.detailTableId);
    newRecordId = await detailTable.addRecord({ fields: fieldsToWrite });

    if (isLinkMode && !detailBackLinkField && config.masterLinkFieldId) {
      try {
        const masterTable = await base.getTableById(config.masterTableId);
        const existingIds = extractRecordIds(masterRecord.fields[config.masterLinkFieldId]);
        const nextIds = Array.from(new Set([...existingIds, newRecordId]));
        await masterTable.setCellValue(config.masterLinkFieldId, masterRecordId, {
          recordIds: nextIds,
          tableId: config.detailTableId
        } as any);
      } catch (e) {
        console.warn('[createDynamicDetailRecord] SingleLink master update skipped:', e);
      }
    }
  }

  return {
    recordId: newRecordId,
    fields: fieldsToWrite,
    displayMap,
    linkedIds: [masterRecordId]
  };
}

export async function updateDynamicDetailRecord(
  config: UniversalTwoTableConfig,
  existingRecord: GenericRecord,
  valuesByFieldId: Record<string, any>,
  allowedEditableFieldIds: string[],
  detailFields: FieldOption[],
  isMock: boolean
): Promise<GenericRecord> {
  const fieldMap = new Map(detailFields.map((f) => [f.id, f]));
  const allowedSet = new Set(allowedEditableFieldIds);
  const fieldsToWrite: Record<string, any> = {};
  const nextRawFields: Record<string, any> = { ...existingRecord.fields };
  const nextDisplayMap: Record<string, string> = { ...existingRecord.displayMap };

  for (const [fieldId, rawVal] of Object.entries(valuesByFieldId)) {
    if (!allowedSet.has(fieldId)) continue;
    const field = fieldMap.get(fieldId);
    if (!field || !EDITABLE_FIELD_TYPES.has(field.type)) continue;

    if (field.type === FieldType.Text || field.type === FieldType.Phone || field.type === FieldType.Url) {
      const str = String(rawVal ?? '').trim();
      fieldsToWrite[fieldId] = str ? [{ type: 'text', text: str }] : null;
      nextRawFields[fieldId] = fieldsToWrite[fieldId];
      nextDisplayMap[fieldId] = str;
    } else if (field.type === FieldType.Number) {
      if (rawVal === '' || rawVal === null || rawVal === undefined) {
        fieldsToWrite[fieldId] = null;
        nextRawFields[fieldId] = null;
        nextDisplayMap[fieldId] = '';
      } else {
        const n = Number(rawVal);
        if (!Number.isNaN(n)) {
          fieldsToWrite[fieldId] = n;
          nextRawFields[fieldId] = n;
          nextDisplayMap[fieldId] = String(n);
        }
      }
    } else if (field.type === FieldType.DateTime) {
      const ms = rawVal ? parseDateToMs(String(rawVal)) : null;
      fieldsToWrite[fieldId] = ms;
      nextRawFields[fieldId] = ms;
      nextDisplayMap[fieldId] = ms ? formatFieldValue(field, ms) : '';
    } else if (field.type === FieldType.Checkbox) {
      const b = Boolean(rawVal);
      fieldsToWrite[fieldId] = b;
      nextRawFields[fieldId] = b;
      nextDisplayMap[fieldId] = b ? '是' : '否';
    } else if (field.type === FieldType.SingleSelect) {
      const opt = (field.options || []).find((o) => o.id === rawVal || o.name === rawVal);
      fieldsToWrite[fieldId] = opt ? { id: opt.id, text: opt.name } : null;
      nextRawFields[fieldId] = fieldsToWrite[fieldId];
      nextDisplayMap[fieldId] = opt ? opt.name : '';
    } else if (field.type === FieldType.MultiSelect) {
      const arr = Array.isArray(rawVal) ? rawVal : [];
      const opts = arr
        .map((id) => (field.options || []).find((o) => o.id === id || o.name === id))
        .filter(Boolean) as SelectOptionItem[];
      fieldsToWrite[fieldId] = opts.length > 0 ? opts.map((o) => ({ id: o.id, text: o.name })) : null;
      nextRawFields[fieldId] = fieldsToWrite[fieldId];
      nextDisplayMap[fieldId] = opts.map((o) => o.name).join(', ');
    } else if (field.type === FieldType.User) {
      fieldsToWrite[fieldId] = rawVal?.id ? [{ id: rawVal.id }] : null;
      nextRawFields[fieldId] = fieldsToWrite[fieldId];
      nextDisplayMap[fieldId] = rawVal?.name || rawVal?.id || '';
    }
  }

  if (!isMock && Object.keys(fieldsToWrite).length > 0) {
    const base = activeBaseInstance || bitable.base;
    const detailTable = await base.getTableById(config.detailTableId);
    await detailTable.setRecord(existingRecord.recordId, { fields: fieldsToWrite });
  }

  return {
    ...existingRecord,
    fields: nextRawFields,
    displayMap: nextDisplayMap
  };
}

export async function toggleDetailCheckbox(
  config: UniversalTwoTableConfig,
  detailRecordId: string,
  fieldId: string,
  nextVal: boolean,
  isMock: boolean
): Promise<void> {
  if (isMock || !fieldId) return;
  const base = activeBaseInstance || bitable.base;
  const detailTable = await base.getTableById(config.detailTableId);
  await detailTable.setCellValue(fieldId, detailRecordId, nextVal);
}

function buildErrorWorkspace(dashState: DashboardState, loadError: string): LoadedWorkspace {
  return {
    isMock: false,
    isAppMode: true,
    loadError,
    dashboardState: dashState,
    bases: [],
    tables: [],
    masterFields: [],
    detailFields: [],
    config: {
      configVersion: 2,
      masterTableId: '',
      detailTableId: '',
      masterLinkFieldId: '',
      detailLinkFieldId: '',
      masterTitle: '主表',
      masterSubtitle: '',
      detailTitle: '附表',
      enableAddDetail: true,
      addButtonText: '新增记录',
      masterColumns: [],
      masterTitleFieldId: '',
      masterSubFieldId: '',
      detailTitleFieldId: '',
      detailTagFieldId: '',
      detailCheckboxFieldId: '',
      detailFields: [],
      addFormFieldIds: [],
      searchFieldIds: [],
      searchPlaceholder: '',
      detailSearchFieldIds: [],
      detailSearchPlaceholder: '',
      filterFieldIds: [],
      enableLinkedFilter: true,
      linkedFilterLabel: '关联状态'
    },
    masterRecords: [],
    detailById: {},
    allDetailRecords: [],
    knownUsers: [],
    permissions: { canAddDetail: false, canEditDetail: false, detailReadable: false }
  };
}

function buildMockWorkspace(dashState: DashboardState): LoadedWorkspace {
  const masterFields: FieldOption[] = [
    { id: 'f_code', name: '编号', type: 1 },
    { id: 'f_name', name: '名称', type: 1 },
    { id: 'f_owner', name: '负责人', type: 1 },
    {
      id: 'f_level',
      name: '优先级',
      type: 3,
      options: [
        { id: 'o1', name: '高' },
        { id: 'o2', name: '中' },
        { id: 'o3', name: '低' }
      ]
    },
    { id: 'f_link', name: '关联明细', type: 21 }
  ];
  const detailFields: FieldOption[] = [
    { id: 'd_link', name: '关联主表', type: 21 },
    { id: 'd_title', name: '跟进人', type: 1 },
    { id: 'd_done', name: '已完成', type: 7 },
    {
      id: 'd_status',
      name: '状态',
      type: 3,
      options: [
        { id: 's1', name: '进行中' },
        { id: 's2', name: '已完成' }
      ]
    },
    { id: 'd_date', name: '日期', type: 5 },
    { id: 'd_note', name: '备注', type: 1 }
  ];
  const detailRec: GenericRecord = {
    recordId: 'mock_d1',
    fields: { d_done: true },
    displayMap: { d_title: '示例跟进人', d_done: '是', d_status: '进行中', d_date: '26/12/20', d_note: '浏览器本地预览示例数据' },
    linkedIds: ['mock_m1']
  };
  const masterRec: GenericRecord = {
    recordId: 'mock_m1',
    fields: {},
    displayMap: { f_code: '001', f_name: '示例主记录', f_owner: '示例负责人', f_level: '高' },
    linkedIds: ['mock_d1']
  };

  return {
    isMock: true,
    isAppMode: false,
    dashboardState: dashState,
    bases: [],
    tables: [
      { id: 't_master', name: '主表' },
      { id: 't_detail', name: '明细表' }
    ],
    masterFields,
    detailFields,
    config: {
      configVersion: 2,
      masterTableId: 't_master',
      detailTableId: 't_detail',
      masterLinkFieldId: 'f_link',
      detailLinkFieldId: 'd_link',
      masterTitle: '主表列表',
      masterSubtitle: '通用两表关联模板',
      detailTitle: '关联明细',
      enableAddDetail: true,
      addButtonText: '新增明细',
      masterColumns: [
        { fieldId: 'f_code', alias: '' },
        { fieldId: 'f_name', alias: '' },
        { fieldId: 'f_owner', alias: '' },
        { fieldId: 'f_level', alias: '' }
      ],
      masterTitleFieldId: 'f_name',
      masterSubFieldId: 'f_owner',
      detailTitleFieldId: 'd_title',
      detailTagFieldId: 'd_status',
      detailCheckboxFieldId: 'd_done',
      detailFields: [
        { fieldId: 'd_date', alias: '' },
        { fieldId: 'd_note', alias: '' }
      ],
      addFormFieldIds: ['d_title', 'd_status', 'd_date', 'd_done', 'd_note'],
      searchFieldIds: ['f_name', 'f_owner'],
      searchPlaceholder: '',
      detailSearchFieldIds: [],
      detailSearchPlaceholder: '',
      filterFieldIds: ['f_level'],
      enableLinkedFilter: true,
      linkedFilterLabel: '关联状态'
    },
    masterRecords: [masterRec],
    detailById: { mock_d1: detailRec },
    allDetailRecords: [detailRec],
    knownUsers: [],
    permissions: { canAddDetail: true, canEditDetail: true, detailReadable: true }
  };
}
