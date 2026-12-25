import React, { useEffect, useMemo, useRef, useState } from 'react';
import { dashboard, DashboardState, FieldType, ThemeModeType } from '@lark-base-open/js-sdk';
import {
  Button,
  Checkbox,
  Empty,
  Input,
  Select,
  Spin,
  Tag,
  Toast,
  Tooltip,
  Typography
} from '@douyinfe/semi-ui';
import { IconEdit, IconPlus, IconSearch } from '@douyinfe/semi-icons';
import {
  createDynamicDetailRecord,
  detectAndLoadWorkspace,
  fetchMissingDetailRecords,
  LoadedWorkspace,
  notifyRendered,
  saveFeishuDashboardConfig,
  saveLocalConfig,
  subscribeDashboardEvents,
  toggleDetailCheckbox,
  updateDynamicDetailRecord
} from './services/bitableService';
import { FieldOption, GenericRecord, UniversalTwoTableConfig } from './types';
import { DynamicAddModal } from './components/DynamicAddModal';
import { ConfigPanel } from './components/ConfigPanel';
import { getColumnLabel } from './utils/format';

const PAGE_SIZE = 100;
const LINKED_COL_KEY = '__linked_count__';

const TAG_COLORS = ['blue', 'cyan', 'green', 'amber', 'orange', 'violet', 'indigo', 'teal'] as const;
function pickSemiTagColor(val: string) {
  let hash = 0;
  for (let i = 0; i < val.length; i += 1) {
    hash = (hash * 31 + val.charCodeAt(i)) % TAG_COLORS.length;
  }
  return TAG_COLORS[Math.abs(hash) % TAG_COLORS.length];
}

function getDefaultColumnWidth(field?: FieldOption, isTitle?: boolean): number {
  if (isTitle) return 160;
  if (!field) return 120;
  if (field.type === FieldType.Checkbox) return 82;
  if (field.type === FieldType.Number) return 96;
  if (field.type === FieldType.SingleSelect) return 104;
  if (field.type === FieldType.DateTime || field.type === FieldType.CreatedTime) return 108;
  return 132;
}

function renderHighlighted(text: string, keyword: string): React.ReactNode {
  const kw = keyword.trim();
  if (!kw || !text) return text;
  const idx = text.toLowerCase().indexOf(kw.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="feishu-find-mark">{text.slice(idx, idx + kw.length)}</mark>
      {text.slice(idx + kw.length)}
    </>
  );
}

export const App: React.FC = () => {
  const [ws, setWs] = useState<LoadedWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedMasterId, setSelectedMasterId] = useState<string>('');

  // Horizontal filter bar states
  const [masterQuery, setMasterQuery] = useState('');
  const [detailQuery, setDetailQuery] = useState('');
  const [dropdownFilters, setDropdownFilters] = useState<Record<string, string>>({});
  const [linkedFilter, setLinkedFilter] = useState<'all' | 'has' | 'none'>('all');

  const [page, setPage] = useState(1);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingDetailRecord, setEditingDetailRecord] = useState<GenericRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [loadingMissingDetails, setLoadingMissingDetails] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configError, setConfigError] = useState('');

  // Resizable column widths & split pane width
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const [detailPanelWidth, setDetailPanelWidth] = useState<number>(390);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const splitContainerRef = useRef<HTMLElement | null>(null);

  // Sync Feishu host light/dark theme automatically
  useEffect(() => {
    const applyTheme = (mode?: ThemeModeType) => {
      if (mode === ThemeModeType.DARK) {
        document.body.setAttribute('theme-mode', 'dark');
      } else {
        document.body.removeAttribute('theme-mode');
      }
    };
    dashboard
      .getTheme()
      .then((t) => applyTheme(t?.theme))
      .catch(() => {});
    let unsub: (() => void) | undefined;
    try {
      unsub = dashboard.onThemeChange((res) => applyTheme(res?.data?.theme));
    } catch {
      // ignore outside host
    }
    return () => {
      try {
        unsub?.();
      } catch {
        // ignore
      }
    };
  }, []);

  const loadData = async (
    override?: Partial<UniversalTwoTableConfig>,
    flags?: { masterChanged?: boolean; detailChanged?: boolean }
  ) => {
    setLoading(true);
    try {
      const loaded = await detectAndLoadWorkspace(override, flags);
      setWs(loaded);
      setColumnWidths(loaded.config.masterColumnWidths || {});
      setDetailPanelWidth(loaded.config.detailPanelWidth || 390);
      if (loaded.masterRecords.length > 0) {
        setSelectedMasterId((prev) =>
          loaded.masterRecords.some((r) => r.recordId === prev)
            ? prev
            : loaded.masterRecords[0].recordId
        );
      } else {
        setSelectedMasterId('');
      }
    } finally {
      setLoading(false);
      notifyRendered();
    }
  };

  useEffect(() => {
    loadData();
    const unsub = subscribeDashboardEvents(() => loadData());
    return unsub;
  }, []);

  const isConfigPanelMode =
    ws?.dashboardState === DashboardState.Create ||
    ws?.dashboardState === DashboardState.Config;

  const masterFieldMap = useMemo(
    () => new Map((ws?.masterFields || []).map((f) => [f.id, f])),
    [ws?.masterFields]
  );
  const detailFieldMap = useMemo(
    () => new Map((ws?.detailFields || []).map((f) => [f.id, f])),
    [ws?.detailFields]
  );

  // Build dropdown options dynamically for each configured horizontal filter field
  const filterOptionsByField = useMemo(() => {
    const result: Record<string, string[]> = {};
    if (!ws) return result;
    for (const fieldId of ws.config.filterFieldIds) {
      const set = new Set<string>();
      const fieldMeta = masterFieldMap.get(fieldId);
      if (fieldMeta?.options?.length) {
        fieldMeta.options.forEach((o) => o.name && set.add(o.name));
      }
      ws.masterRecords.forEach((r) => {
        const val = r.displayMap[fieldId];
        if (!val) return;
        if (fieldMeta?.type === FieldType.MultiSelect) {
          val.split(',').forEach((part) => {
            const t = part.trim();
            if (t) set.add(t);
          });
        } else {
          set.add(val);
        }
      });
      result[fieldId] = Array.from(set);
    }
    return result;
  }, [ws, masterFieldMap]);

  const filteredMasterRecords = useMemo(() => {
    if (!ws) return [];
    const mq = masterQuery.trim().toLowerCase();
    const dq = detailQuery.trim().toLowerCase();
    const cfg = ws.config;

    return ws.masterRecords.filter((rec) => {
      if (mq && cfg.searchFieldIds.length > 0) {
        const hit = cfg.searchFieldIds.some((fid) =>
          (rec.displayMap[fid] || '').toLowerCase().includes(mq)
        );
        if (!hit) return false;
      }

      if (dq && cfg.detailSearchFieldIds.length > 0) {
        const linked = rec.linkedIds.map((id) => ws.detailById[id]).filter(Boolean);
        const hit = linked.some((d) =>
          cfg.detailSearchFieldIds.some((fid) =>
            (d.displayMap[fid] || '').toLowerCase().includes(dq)
          )
        );
        if (!hit) return false;
      }

      for (const fieldId of cfg.filterFieldIds) {
        const selectedVal = dropdownFilters[fieldId];
        if (!selectedVal || selectedVal === '__ALL__') continue;
        const cellVal = rec.displayMap[fieldId] || '';
        const fieldMeta = masterFieldMap.get(fieldId);
        if (fieldMeta?.type === FieldType.MultiSelect) {
          if (!cellVal.split(',').map((s) => s.trim()).includes(selectedVal)) return false;
        } else if (cellVal !== selectedVal) {
          return false;
        }
      }

      if (cfg.enableLinkedFilter) {
        if (linkedFilter === 'has' && rec.linkedIds.length === 0) return false;
        if (linkedFilter === 'none' && rec.linkedIds.length > 0) return false;
      }

      return true;
    });
  }, [ws, masterQuery, detailQuery, dropdownFilters, linkedFilter, masterFieldMap]);

  useEffect(() => {
    setPage(1);
  }, [masterQuery, detailQuery, dropdownFilters, linkedFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredMasterRecords.length / PAGE_SIZE));
  const pagedMasterRecords = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredMasterRecords.slice(start, start + PAGE_SIZE);
  }, [filteredMasterRecords, page]);

  const selectedMaster: GenericRecord | undefined = useMemo(() => {
    if (!ws) return undefined;
    return (
      ws.masterRecords.find((r) => r.recordId === selectedMasterId) || filteredMasterRecords[0]
    );
  }, [ws, selectedMasterId, filteredMasterRecords]);

  const linkedDetails: GenericRecord[] = useMemo(() => {
    if (!ws || !selectedMaster) return [];
    return selectedMaster.linkedIds.map((id) => ws.detailById[id]).filter(Boolean);
  }, [ws, selectedMaster]);

  // On-demand fetch if any linked detail recordId wasn't in initial batch
  useEffect(() => {
    if (!ws || !selectedMaster || !ws.permissions.detailReadable || ws.isMock) return;
    const missing = selectedMaster.linkedIds.filter((id) => !ws.detailById[id]);
    if (missing.length === 0) return;
    let cancelled = false;
    setLoadingMissingDetails(true);
    fetchMissingDetailRecords(ws.config, missing, ws.detailFields, ws.isMock)
      .then((fetched) => {
        if (cancelled || Object.keys(fetched).length === 0) return;
        setWs((prev) =>
          prev
            ? {
                ...prev,
                detailById: { ...prev.detailById, ...fetched }
              }
            : prev
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingMissingDetails(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedMaster?.recordId, ws?.config.detailTableId]);

  const patchConfig = (patch: Partial<UniversalTwoTableConfig>) => {
    setWs((prev) => {
      if (!prev) return prev;
      const nextCfg = { ...prev.config, ...patch };
      saveLocalConfig(nextCfg);
      return { ...prev, config: nextCfg };
    });
  };

  // Drag handler for master table column resize
  const handleStartColumnResize = (
    e: React.MouseEvent,
    colKey: string,
    initialWidth: number
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    let latestWidth = initialWidth;

    const onMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startX;
      latestWidth = Math.max(60, Math.min(480, Math.round(initialWidth + delta)));
      setColumnWidths((prev) => ({ ...prev, [colKey]: latestWidth }));
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      setColumnWidths((prev) => {
        const next = { ...prev, [colKey]: latestWidth };
        patchConfig({ masterColumnWidths: next });
        return next;
      });
    };

    document.body.style.cursor = 'col-resize';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleResetColumnWidth = (colKey: string) => {
    setColumnWidths((prev) => {
      const next = { ...prev };
      delete next[colKey];
      patchConfig({ masterColumnWidths: next });
      return next;
    });
  };

  // Drag handler for left/right split panel resizer
  const handleStartSplitResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = detailPanelWidth;
    const containerWidth = splitContainerRef.current?.clientWidth || window.innerWidth;
    const maxDetailWidth = Math.max(420, Math.floor(containerWidth * 0.65));
    let latestWidth = startWidth;
    setIsDraggingSplit(true);

    const onMove = (moveEvent: MouseEvent) => {
      // Moving divider left increases right panel width
      const delta = startX - moveEvent.clientX;
      latestWidth = Math.max(280, Math.min(maxDetailWidth, Math.round(startWidth + delta)));
      setDetailPanelWidth(latestWidth);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      setIsDraggingSplit(false);
      patchConfig({ detailPanelWidth: latestWidth });
    };

    document.body.style.cursor = 'col-resize';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleAddDetail = async (valuesByFieldId: Record<string, any>) => {
    if (!ws || !selectedMaster) return;
    setSubmitting(true);
    try {
      const created = await createDynamicDetailRecord(
        ws.config,
        selectedMaster,
        valuesByFieldId,
        ws.masterFields,
        ws.detailFields,
        ws.isMock
      );
      setWs((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          masterRecords: prev.masterRecords.map((m) =>
            m.recordId === selectedMaster.recordId
              ? { ...m, linkedIds: [created.recordId, ...m.linkedIds] }
              : m
          ),
          detailById: { ...prev.detailById, [created.recordId]: created },
          allDetailRecords: [created, ...prev.allDetailRecords]
        };
      });
      setShowAddModal(false);
      Toast.success(`已成功${ws.config.addButtonText || '新增记录'}并自动关联`);
    } catch (err: any) {
      Toast.error(`提交失败：${err?.message || '请检查多维表格写入权限'}`);
      throw err;
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditDetail = async (valuesByFieldId: Record<string, any>) => {
    if (!ws || !editingDetailRecord) return;
    const allowedEditable = ws.config.editableDetailFieldIds || [];
    if (allowedEditable.length === 0) {
      Toast.warning('未配置可编辑字段');
      return;
    }
    setSubmitting(true);
    try {
      const updated = await updateDynamicDetailRecord(
        ws.config,
        editingDetailRecord,
        valuesByFieldId,
        allowedEditable,
        ws.detailFields,
        ws.isMock
      );
      setWs((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          detailById: { ...prev.detailById, [updated.recordId]: updated },
          allDetailRecords: prev.allDetailRecords.map((r) =>
            r.recordId === updated.recordId ? updated : r
          )
        };
      });
      setEditingDetailRecord(null);
      Toast.success('已保存修改');
    } catch (err: any) {
      Toast.error(`保存失败：${err?.message || '请检查多维表格编辑权限'}`);
      throw err;
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleCheckbox = async (detailRec: GenericRecord) => {
    if (!ws || !ws.config.detailCheckboxFieldId) return;
    const fid = ws.config.detailCheckboxFieldId;
    const nextVal = !Boolean(detailRec.fields[fid]);
    try {
      await toggleDetailCheckbox(ws.config, detailRec.recordId, fid, nextVal, ws.isMock);
      setWs((prev) => {
        if (!prev) return prev;
        const updated: GenericRecord = {
          ...detailRec,
          fields: { ...detailRec.fields, [fid]: nextVal },
          displayMap: { ...detailRec.displayMap, [fid]: nextVal ? '是' : '否' }
        };
        return {
          ...prev,
          detailById: { ...prev.detailById, [detailRec.recordId]: updated }
        };
      });
    } catch {
      Toast.error('更新勾选状态失败，请检查权限');
    }
  };

  const handlePersistConfig = async (cfgToSave: UniversalTwoTableConfig) => {
    setSavingConfig(true);
    setConfigError('');
    try {
      const safeGroupField =
        ws?.masterFields.find(
          (f) =>
            f.id === cfgToSave.masterTitleFieldId &&
            (f.type === FieldType.Text || f.type === FieldType.SingleSelect || f.type === FieldType.Number)
        ) ||
        ws?.masterFields.find(
          (f) => f.type === FieldType.Text || f.type === FieldType.SingleSelect || f.type === FieldType.Number
        ) ||
        ws?.masterFields[0];
      const primaryFieldId = safeGroupField?.id || '';
      const res = await saveFeishuDashboardConfig(cfgToSave, primaryFieldId);
      if (res.ok) {
        Toast.success('配置已保存');
        if (isConfigPanelMode) {
          setTimeout(() => {
            setConfigError(
              `已调用飞书保存接口(${res.method || 'ok'} / state=${ws?.dashboardState || ''})，若弹窗未自动关闭，请截图此提示反馈`
            );
          }, 2500);
        }
      } else {
        const errText = `保存失败：${res.error || '请检查数据源权限'}`;
        setConfigError(errText);
        Toast.error(errText);
      }
      return res;
    } finally {
      setSavingConfig(false);
    }
  };

  const computedMasterPlaceholder = useMemo(() => {
    if (!ws) return '搜索...';
    if (ws.config.searchPlaceholder.trim()) return ws.config.searchPlaceholder.trim();
    const names = ws.config.searchFieldIds
      .map((id) => masterFieldMap.get(id)?.name)
      .filter(Boolean);
    return names.length > 0 ? `搜索 ${names.join(' / ')}` : '搜索...';
  }, [ws, masterFieldMap]);

  const selectedMasterTitle =
    selectedMaster && ws?.config.masterTitleFieldId
      ? selectedMaster.displayMap[ws.config.masterTitleFieldId]
      : selectedMaster && ws?.config.masterColumns[0]
        ? selectedMaster.displayMap[ws.config.masterColumns[0].fieldId]
        : '';

  const selectedMasterSub =
    selectedMaster && ws?.config.masterSubFieldId
      ? selectedMaster.displayMap[ws.config.masterSubFieldId]
      : '';

  const showFilterBar = Boolean(
    ws &&
      (ws.config.searchFieldIds.length > 0 ||
        ws.config.detailSearchFieldIds.length > 0 ||
        ws.config.filterFieldIds.length > 0 ||
        ws.config.enableLinkedFilter)
  );

  const hasAnyActiveFilter =
    Boolean(masterQuery) ||
    Boolean(detailQuery) ||
    linkedFilter !== 'all' ||
    Object.values(dropdownFilters).some((v) => v && v !== '__ALL__');

  const canShowEditButton = Boolean(
    ws &&
      ws.config.enableEditDetail !== false &&
      ws.permissions.canEditDetail &&
      (ws.config.editableDetailFieldIds?.length || 0) > 0
  );

  // Resolve exact pixel width for each master column
  const resolvedColumnWidths = useMemo(() => {
    const cols = ws?.config.masterColumns || [];
    const widths: Record<string, number> = {};
    let total = 0;
    for (const col of cols) {
      const f = masterFieldMap.get(col.fieldId);
      const isTitle = col.fieldId === ws?.config.masterTitleFieldId;
      const w = columnWidths[col.fieldId] || getDefaultColumnWidth(f, isTitle);
      widths[col.fieldId] = w;
      total += w;
    }
    const linkedW = columnWidths[LINKED_COL_KEY] || 72;
    widths[LINKED_COL_KEY] = linkedW;
    total += linkedW;
    return { widths, total };
  }, [ws?.config.masterColumns, ws?.config.masterTitleFieldId, masterFieldMap, columnWidths]);

  const gridCols = ws?.config.detailGridColumns || 4;

  const mainContent = (
    <div className={`feishu-app-shell ${isDraggingSplit ? 'is-resizing' : ''}`}>
      {/* 横向平铺筛选栏（无导出、无表配置、无刷新、无字段配置） */}
      {showFilterBar && ws && (
        <header className="feishu-toolbar">
          <div className="feishu-toolbar-left">
            {ws.config.searchFieldIds.length > 0 && (
              <Input
                size="small"
                prefix={<IconSearch />}
                showClear
                style={{ width: 200 }}
                placeholder={computedMasterPlaceholder}
                value={masterQuery}
                onChange={setMasterQuery}
              />
            )}

            {ws.config.detailSearchFieldIds.length > 0 && (
              <Input
                size="small"
                prefix={<IconSearch />}
                showClear
                style={{ width: 170 }}
                placeholder={ws.config.detailSearchPlaceholder || `搜索${ws.config.detailTitle}`}
                value={detailQuery}
                onChange={setDetailQuery}
              />
            )}

            {ws.config.filterFieldIds.map((fieldId) => {
              const colCfg = ws.config.masterColumns.find((c) => c.fieldId === fieldId);
              const label =
                (colCfg?.alias && colCfg.alias.trim()) ||
                masterFieldMap.get(fieldId)?.name ||
                '筛选';
              const opts = filterOptionsByField[fieldId] || [];
              return (
                <Select
                  key={fieldId}
                  size="small"
                  filter
                  showClear
                  placeholder={`${label}：全部`}
                  style={{ minWidth: 124, maxWidth: 180 }}
                  value={dropdownFilters[fieldId] || undefined}
                  onChange={(v) =>
                    setDropdownFilters((prev) => ({
                      ...prev,
                      [fieldId]: v ? String(v) : ''
                    }))
                  }
                  optionList={opts.map((o) => ({ value: o, label: `${label}：${o}` }))}
                />
              );
            })}

            {ws.config.enableLinkedFilter && (
              <Select
                size="small"
                style={{ width: 136 }}
                value={linkedFilter}
                onChange={(v) => setLinkedFilter((v as any) || 'all')}
                optionList={[
                  { value: 'all', label: `${ws.config.linkedFilterLabel || '关联状态'}：全部` },
                  { value: 'has', label: `${ws.config.linkedFilterLabel || '关联状态'}：有关联` },
                  { value: 'none', label: `${ws.config.linkedFilterLabel || '关联状态'}：无关联` }
                ]}
              />
            )}

            {hasAnyActiveFilter && (
              <Button
                size="small"
                theme="borderless"
                type="tertiary"
                onClick={() => {
                  setMasterQuery('');
                  setDetailQuery('');
                  setDropdownFilters({});
                  setLinkedFilter('all');
                }}
              >
                重置
              </Button>
            )}
          </div>
        </header>
      )}

      {ws?.loadError ? (
        <div className="feishu-panel feishu-center-box">
          <Empty title="未能读取多维表格数据" description={ws.loadError}>
            <Button theme="solid" type="primary" onClick={() => loadData()}>
              重新加载
            </Button>
          </Empty>
        </div>
      ) : (
        <main className="split-layout" ref={splitContainerRef}>
          {/* 左侧主表 */}
          <section className="feishu-panel master-panel">
            <div className="feishu-panel-header">
              <div className="panel-title-group">
                <Typography.Title heading={6} style={{ margin: 0 }}>
                  {ws?.config.masterTitle || '主表'}
                </Typography.Title>
                <Typography.Text type="tertiary" size="small">
                  {filteredMasterRecords.length} 条记录
                  {ws?.config.masterSubtitle ? ` · ${ws.config.masterSubtitle}` : ''}
                </Typography.Text>
              </div>
            </div>

            <div className="table-scroll">
              {loading ? (
                <div className="feishu-center-box" style={{ minHeight: 240 }}>
                  <Spin tip="正在从飞书多维表格加载数据..." />
                </div>
              ) : (
                <table
                  className="data-table"
                  style={{ width: Math.max(resolvedColumnWidths.total, 100), minWidth: '100%' }}
                >
                  <colgroup>
                    {(ws?.config.masterColumns || []).map((col) => (
                      <col
                        key={col.fieldId}
                        style={{ width: resolvedColumnWidths.widths[col.fieldId] }}
                      />
                    ))}
                    <col style={{ width: resolvedColumnWidths.widths[LINKED_COL_KEY] }} />
                  </colgroup>
                  <thead>
                    <tr>
                      {(ws?.config.masterColumns || []).map((col) => {
                        const f = masterFieldMap.get(col.fieldId);
                        const isNum = f?.type === FieldType.Number;
                        const label = getColumnLabel(col, masterFieldMap);
                        const curW = resolvedColumnWidths.widths[col.fieldId];
                        return (
                          <th key={col.fieldId} className={isNum ? 'num' : ''} title={label}>
                            <div className="th-inner ellipsis">{label}</div>
                            <span
                              className="col-resize-handle"
                              title="拖动调整列宽，双击恢复默认"
                              onMouseDown={(e) => handleStartColumnResize(e, col.fieldId, curW)}
                              onDoubleClick={() => handleResetColumnWidth(col.fieldId)}
                            />
                          </th>
                        );
                      })}
                      <th className="num" title="关联数">
                        <div className="th-inner ellipsis">关联数</div>
                        <span
                          className="col-resize-handle"
                          title="拖动调整列宽，双击恢复默认"
                          onMouseDown={(e) =>
                            handleStartColumnResize(
                              e,
                              LINKED_COL_KEY,
                              resolvedColumnWidths.widths[LINKED_COL_KEY]
                            )
                          }
                          onDoubleClick={() => handleResetColumnWidth(LINKED_COL_KEY)}
                        />
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedMasterRecords.length === 0 ? (
                      <tr>
                        <td
                          colSpan={(ws?.config.masterColumns.length || 1) + 1}
                          className="table-empty"
                        >
                          暂无符合条件的记录
                        </td>
                      </tr>
                    ) : (
                      pagedMasterRecords.map((rec) => {
                        const isActive = selectedMaster?.recordId === rec.recordId;
                        return (
                          <tr
                            key={rec.recordId}
                            className={isActive ? 'row-active' : ''}
                            onClick={() => setSelectedMasterId(rec.recordId)}
                          >
                            {(ws?.config.masterColumns || []).map((col) => {
                              const f = masterFieldMap.get(col.fieldId);
                              const val = rec.displayMap[col.fieldId] || '';
                              const isNum = f?.type === FieldType.Number;
                              const isSelect = f?.type === FieldType.SingleSelect;
                              const isTitle = col.fieldId === ws?.config.masterTitleFieldId;
                              return (
                                <td
                                  key={col.fieldId}
                                  className={
                                    isNum ? 'num' : isTitle ? 'ellipsis title-cell' : 'ellipsis'
                                  }
                                  title={val}
                                >
                                  {isSelect && val ? (
                                    <Tag size="small" color={pickSemiTagColor(val)}>
                                      {renderHighlighted(val, masterQuery)}
                                    </Tag>
                                  ) : (
                                    renderHighlighted(val, masterQuery)
                                  )}
                                </td>
                              );
                            })}
                            <td className="num muted">
                              {rec.linkedIds.length > 0 ? (
                                <span className="linked-count-badge">{rec.linkedIds.length}</span>
                              ) : (
                                ''
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              )}
            </div>

            {totalPages > 1 && (
              <div className="pagination">
                <Typography.Text type="tertiary" size="small">
                  第 {page} / {totalPages} 页（共 {filteredMasterRecords.length} 条）
                </Typography.Text>
                <div className="page-btns">
                  <Button
                    size="small"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    上一页
                  </Button>
                  <Button
                    size="small"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    下一页
                  </Button>
                </div>
              </div>
            )}
          </section>

          {/* 可拖动左右分栏分隔条 */}
          <div
            className={`split-resizer ${isDraggingSplit ? 'active' : ''}`}
            title="左右拖动调整视图宽度"
            onMouseDown={handleStartSplitResize}
          >
            <span className="split-resizer-grip" />
          </div>

          {/* 右侧附表 */}
          <aside className="feishu-panel detail-panel" style={{ flex: `0 0 ${detailPanelWidth}px` }}>
            <div className="feishu-panel-header">
              <div className="panel-title-group">
                <Typography.Title heading={6} style={{ margin: 0 }}>
                  {ws?.config.detailTitle || '附表'}
                </Typography.Title>
                {selectedMaster && (
                  <span className="detail-count-pill">{linkedDetails.length} 条</span>
                )}
              </div>
              {ws?.config.enableAddDetail && ws.permissions.canAddDetail && (
                <Button
                  size="small"
                  theme="solid"
                  type="primary"
                  icon={<IconPlus />}
                  disabled={!selectedMaster}
                  onClick={() => setShowAddModal(true)}
                >
                  {ws.config.addButtonText || '新增记录'}
                </Button>
              )}
            </div>

            {selectedMaster ? (
              <>
                <div className="selected-project-bar">
                  <Typography.Text strong style={{ display: 'block', fontSize: 14 }}>
                    {selectedMasterTitle || '当前选中记录'}
                  </Typography.Text>
                  {selectedMasterSub && (
                    <Typography.Text type="tertiary" size="small">
                      {selectedMasterSub}
                    </Typography.Text>
                  )}
                </div>

                <div className="detail-body">
                  {ws && !ws.permissions.detailReadable ? (
                    <div className="feishu-center-box" style={{ minHeight: 200 }}>
                      <Empty
                        title="无权查看附表数据"
                        description={
                          ws.permissions.detailPermissionError ||
                          '请联系管理员在飞书应用权限中开启该数据表的查看权限'
                        }
                      />
                    </div>
                  ) : loadingMissingDetails && linkedDetails.length === 0 ? (
                    <div className="feishu-center-box" style={{ minHeight: 200 }}>
                      <Spin tip="正在加载关联明细..." />
                    </div>
                  ) : linkedDetails.length === 0 ? (
                    <div className="feishu-center-box" style={{ minHeight: 200 }}>
                      <Empty
                        title={`暂无关联的${ws?.config.detailTitle || '记录'}`}
                        description={
                          ws?.config.enableAddDetail && ws.permissions.canAddDetail
                            ? `点击右上角「${ws.config.addButtonText || '新增记录'}」即可新建并自动关联`
                            : undefined
                        }
                      />
                    </div>
                  ) : (
                    <div className="resource-list">
                      {linkedDetails.map((det) => {
                        const cardTitle = ws?.config.detailTitleFieldId
                          ? det.displayMap[ws.config.detailTitleFieldId]
                          : '';
                        const cardTag = ws?.config.detailTagFieldId
                          ? det.displayMap[ws.config.detailTagFieldId]
                          : '';
                        const checkboxFid = ws?.config.detailCheckboxFieldId || '';
                        const checkboxField = checkboxFid
                          ? detailFieldMap.get(checkboxFid)
                          : undefined;
                        const checkedVal = checkboxFid ? Boolean(det.fields[checkboxFid]) : false;

                        return (
                          <div key={det.recordId} className="feishu-detail-card">
                            {(cardTitle || cardTag || checkboxFid || canShowEditButton) && (
                              <div className="resource-card-top">
                                <div className="detail-title-pill">
                                  <span className="detail-title-text" title={cardTitle || '未命名记录'}>
                                    {cardTitle || '未命名记录'}
                                  </span>
                                  {canShowEditButton && (
                                    <Tooltip content="编辑记录">
                                      <button
                                        type="button"
                                        className="detail-edit-btn"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setEditingDetailRecord(det);
                                        }}
                                      >
                                        <IconEdit size="small" />
                                      </button>
                                    </Tooltip>
                                  )}
                                </div>

                                {(checkboxFid || cardTag) && (
                                  <div className="resource-status-group">
                                    {checkboxFid && (
                                      <label
                                        className={`detail-check-chip ${checkedVal ? 'checked' : ''}`}
                                      >
                                        <Checkbox
                                          checked={checkedVal}
                                          disabled={!ws?.permissions.canEditDetail}
                                          onChange={() => handleToggleCheckbox(det)}
                                        />
                                        <span>{checkboxField?.name || '已完成'}</span>
                                      </label>
                                    )}
                                    {cardTag && (
                                      <Tag size="small" color={pickSemiTagColor(cardTag)}>
                                        {cardTag}
                                      </Tag>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}

                            {ws && ws.config.detailFields.length > 0 && (
                              <div
                                className="detail-kv-grid"
                                style={{
                                  gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`
                                }}
                              >
                                {ws.config.detailFields.map((col) => {
                                  const label = getColumnLabel(col, detailFieldMap);
                                  const rawVal = det.displayMap[col.fieldId] || '';
                                  const val = rawVal || '—';
                                  const isWide = rawVal.length > 26;
                                  return (
                                    <div
                                      key={col.fieldId}
                                      className={`detail-kv-item ${isWide ? 'wide' : ''}`}
                                    >
                                      <div className="metric-label" title={label}>
                                        {label}
                                      </div>
                                      <div
                                        className={`metric-val ${!rawVal ? 'is-empty' : ''}`}
                                        title={rawVal}
                                      >
                                        {val}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="feishu-center-box" style={{ minHeight: 200 }}>
                <Typography.Text type="tertiary">请在左侧点击选择一条记录</Typography.Text>
              </div>
            )}
          </aside>
        </main>
      )}

      {ws && selectedMaster && (
        <DynamicAddModal
          visible={showAddModal}
          mode="add"
          config={ws.config}
          masterRecord={selectedMaster}
          masterTitleText={selectedMasterTitle}
          detailFields={ws.detailFields}
          knownUsers={ws.knownUsers}
          submitting={submitting}
          onClose={() => setShowAddModal(false)}
          onSubmit={handleAddDetail}
        />
      )}

      {ws && selectedMaster && (
        <DynamicAddModal
          visible={Boolean(editingDetailRecord)}
          mode="edit"
          config={ws.config}
          masterRecord={selectedMaster}
          masterTitleText={selectedMasterTitle}
          initialRecord={editingDetailRecord}
          detailFields={ws.detailFields}
          knownUsers={ws.knownUsers}
          submitting={submitting}
          onClose={() => setEditingDetailRecord(null)}
          onSubmit={handleEditDetail}
        />
      )}
    </div>
  );

  // Feishu App Plugin Create / Config state: Left live preview + 340px right config panel
  if (isConfigPanelMode && ws) {
    return (
      <div className="config-widget-dialog-container">
        <div className="config-widget-dialog-preview">{mainContent}</div>
        <div className="config-widget-dialog-settings">
          <div className="settings-scroll">
            <div className="semi-section-hd" style={{ marginBottom: 10 }}>
              <Typography.Title heading={6} style={{ margin: 0 }}>
                两表关联模板配置
              </Typography.Title>
              <Tag size="small" color="blue">
                v2.4.2
              </Tag>
            </div>
            <ConfigPanel
              bases={ws.bases}
              tables={ws.tables}
              masterFields={ws.masterFields}
              detailFields={ws.detailFields}
              config={ws.config}
              onPatchConfig={patchConfig}
              onChangeDataSource={(patch, flags) => loadData(patch, flags)}
            />
          </div>
          <div className="settings-footer">
            {configError && (
              <Typography.Text
                type="danger"
                size="small"
                style={{ lineHeight: 1.4, wordBreak: 'break-all' }}
              >
                {configError}
              </Typography.Text>
            )}
            <Button
              theme="solid"
              type="primary"
              block
              loading={savingConfig}
              onClick={() => handlePersistConfig(ws.config)}
            >
              确定
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return mainContent;
};
