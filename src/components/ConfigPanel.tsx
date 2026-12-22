import React, { useMemo, useState } from 'react';
import { FieldType } from '@lark-base-open/js-sdk';
import { Button, Input, Select, Switch, TabPane, Tabs, Typography } from '@douyinfe/semi-ui';
import { IconArrowDown, IconArrowUp, IconSearch } from '@douyinfe/semi-icons';
import {
  BaseOption,
  ColumnDisplayConfig,
  FieldOption,
  TableOption,
  UniversalTwoTableConfig
} from '../types';
import { EDITABLE_FIELD_TYPES, LINK_FIELD_TYPES } from '../services/bitableService';

interface Props {
  bases: BaseOption[];
  tables: TableOption[];
  masterFields: FieldOption[];
  detailFields: FieldOption[];
  config: UniversalTwoTableConfig;
  onPatchConfig: (patch: Partial<UniversalTwoTableConfig>) => void;
  onChangeDataSource: (
    patch: Partial<UniversalTwoTableConfig>,
    flags: { masterChanged?: boolean; detailChanged?: boolean }
  ) => void;
}

export const ConfigPanel: React.FC<Props> = ({
  bases,
  tables,
  masterFields,
  detailFields,
  config,
  onPatchConfig,
  onChangeDataSource
}) => {
  const [fieldSearch, setFieldSearch] = useState('');

  const nonLinkMasterFields = useMemo(
    () => masterFields.filter((f) => !LINK_FIELD_TYPES.has(f.type)),
    [masterFields]
  );
  const nonLinkDetailFields = useMemo(
    () => detailFields.filter((f) => !LINK_FIELD_TYPES.has(f.type)),
    [detailFields]
  );
  const editableDetailFields = useMemo(
    () => nonLinkDetailFields.filter((f) => EDITABLE_FIELD_TYPES.has(f.type)),
    [nonLinkDetailFields]
  );
  const checkboxDetailFields = useMemo(
    () => nonLinkDetailFields.filter((f) => f.type === FieldType.Checkbox),
    [nonLinkDetailFields]
  );

  const masterFieldMap = useMemo(
    () => new Map(masterFields.map((f) => [f.id, f])),
    [masterFields]
  );
  const detailFieldMap = useMemo(
    () => new Map(detailFields.map((f) => [f.id, f])),
    [detailFields]
  );

  const toggleColumn = (
    list: ColumnDisplayConfig[],
    fieldId: string,
    show: boolean
  ): ColumnDisplayConfig[] => {
    const exists = list.some((c) => c.fieldId === fieldId);
    if (show && !exists) return [...list, { fieldId, alias: '' }];
    if (!show && exists) return list.filter((c) => c.fieldId !== fieldId);
    return list;
  };

  const updateAlias = (
    list: ColumnDisplayConfig[],
    fieldId: string,
    alias: string
  ): ColumnDisplayConfig[] =>
    list.map((c) => (c.fieldId === fieldId ? { ...c, alias } : c));

  const moveColumn = (
    list: ColumnDisplayConfig[],
    index: number,
    delta: -1 | 1
  ): ColumnDisplayConfig[] => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= list.length) return list;
    const copy = [...list];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, item);
    return copy;
  };

  // Ordered list: visible columns first (in their configured order), then hidden fields
  const renderFieldVisibilityList = (
    allFields: FieldOption[],
    visibleCols: ColumnDisplayConfig[],
    fieldMap: Map<string, FieldOption>,
    onChange: (next: ColumnDisplayConfig[]) => void
  ) => {
    const kw = fieldSearch.trim().toLowerCase();
    const visibleIds = new Set(visibleCols.map((c) => c.fieldId));
    const hiddenFields = allFields.filter((f) => !visibleIds.has(f.id));

    return (
      <div className="semi-vis-list">
        {visibleCols.map((col, idx) => {
          const f = fieldMap.get(col.fieldId);
          if (!f) return null;
          if (kw && !f.name.toLowerCase().includes(kw) && !(col.alias || '').toLowerCase().includes(kw)) {
            return null;
          }
          return (
            <div key={col.fieldId} className="semi-vis-row">
              <Switch
                size="small"
                checked
                onChange={(checked) => onChange(toggleColumn(visibleCols, col.fieldId, checked))}
              />
              <span className="semi-vis-name" title={f.name}>
                {f.name}
              </span>
              <Input
                size="small"
                style={{ width: 82 }}
                placeholder="简称"
                value={col.alias || ''}
                onChange={(v) => onChange(updateAlias(visibleCols, col.fieldId, v))}
              />
              <Button
                size="small"
                theme="borderless"
                type="tertiary"
                icon={<IconArrowUp size="small" />}
                disabled={idx === 0}
                onClick={() => onChange(moveColumn(visibleCols, idx, -1))}
              />
              <Button
                size="small"
                theme="borderless"
                type="tertiary"
                icon={<IconArrowDown size="small" />}
                disabled={idx === visibleCols.length - 1}
                onClick={() => onChange(moveColumn(visibleCols, idx, 1))}
              />
            </div>
          );
        })}

        {hiddenFields.map((f) => {
          if (kw && !f.name.toLowerCase().includes(kw)) return null;
          return (
            <div key={f.id} className="semi-vis-row hidden-row">
              <Switch
                size="small"
                checked={false}
                onChange={(checked) => onChange(toggleColumn(visibleCols, f.id, checked))}
              />
              <span className="semi-vis-name muted" title={f.name}>
                {f.name}
              </span>
              <Typography.Text type="tertiary" size="small">
                已隐藏
              </Typography.Text>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <Tabs type="button" size="small" defaultActiveKey="source" className="semi-cfg-tabs">
      <TabPane tab="数据源" itemKey="source">
        <div className="semi-cfg-stack">
          {bases.length > 0 && (
            <div className="semi-field-row">
              <div className="semi-field-label">多维表格</div>
              <Select
                filter
                style={{ width: '100%' }}
                value={config.baseToken || undefined}
                onChange={(v) =>
                  onChangeDataSource(
                    {
                      baseToken: String(v || ''),
                      masterTableId: '',
                      detailTableId: '',
                      masterLinkFieldId: '',
                      detailLinkFieldId: ''
                    },
                    { masterChanged: true, detailChanged: true }
                  )
                }
                optionList={bases.map((b) => ({ value: b.token, label: b.name }))}
              />
            </div>
          )}

          <div className="semi-field-row">
            <div className="semi-field-label">左侧主表</div>
            <Select
              filter
              style={{ width: '100%' }}
              value={config.masterTableId || undefined}
              onChange={(v) =>
                onChangeDataSource(
                  { ...config, masterTableId: String(v || ''), masterLinkFieldId: '' },
                  { masterChanged: true }
                )
              }
              optionList={tables.map((t) => ({ value: t.id, label: t.name }))}
            />
          </div>

          <div className="semi-field-row">
            <div className="semi-field-label">主表板块名称</div>
            <Input
              value={config.masterTitle}
              placeholder="例如：项目列表 / 客户看板"
              onChange={(v) => onPatchConfig({ masterTitle: v })}
            />
          </div>

          <div className="semi-field-row">
            <div className="semi-field-label">主表副标题（选填）</div>
            <Input
              value={config.masterSubtitle}
              placeholder="留空则仅显示记录总数"
              onChange={(v) => onPatchConfig({ masterSubtitle: v })}
            />
          </div>

          <div className="semi-field-row">
            <div className="semi-field-label">右侧附表</div>
            <Select
              filter
              style={{ width: '100%' }}
              value={config.detailTableId || undefined}
              onChange={(v) =>
                onChangeDataSource(
                  { ...config, detailTableId: String(v || ''), detailLinkFieldId: '' },
                  { detailChanged: true }
                )
              }
              optionList={tables.map((t) => ({ value: t.id, label: t.name }))}
            />
          </div>

          <div className="semi-field-row">
            <div className="semi-field-label">附表板块名称</div>
            <Input
              value={config.detailTitle}
              placeholder="例如：跟进记录 / 关联明细"
              onChange={(v) => onPatchConfig({ detailTitle: v })}
            />
          </div>

          {(() => {
            const selectedMasterLink = masterFields.find((f) => f.id === config.masterLinkFieldId);
            const isMasterLinkType = Boolean(
              selectedMasterLink && LINK_FIELD_TYPES.has(selectedMasterLink.type)
            );
            const detailPrimary = detailFields.find((f) => f.isPrimary) || detailFields[0];
            const sortedMasterOptions = [
              ...masterFields.filter((f) => LINK_FIELD_TYPES.has(f.type)),
              ...masterFields.filter((f) => !LINK_FIELD_TYPES.has(f.type))
            ].map((f) => ({
              value: f.id,
              label: LINK_FIELD_TYPES.has(f.type)
                ? `${f.name}（${f.type === FieldType.DuplexLink ? '双向关联' : '单向关联'}）`
                : `${f.name}（自由字段匹配）`
            }));

            return (
              <>
                <div className="semi-field-row">
                  <div className="semi-field-label">主表匹配字段（关联字段或自由字段）</div>
                  <Select
                    filter
                    style={{ width: '100%' }}
                    placeholder="选择关联字段或任意字段"
                    value={config.masterLinkFieldId || undefined}
                    onChange={(v) => {
                      const nextId = String(v || '');
                      const nextF = masterFields.find((f) => f.id === nextId);
                      const nextIsLink = Boolean(nextF && LINK_FIELD_TYPES.has(nextF.type));
                      onChangeDataSource(
                        {
                          ...config,
                          masterLinkFieldId: nextId,
                          detailLinkFieldId: nextIsLink ? detailPrimary?.id || '' : config.detailLinkFieldId
                        },
                        {}
                      );
                    }}
                    optionList={sortedMasterOptions}
                  />
                </div>

                <div className="semi-field-row">
                  <div className="semi-field-label">
                    {isMasterLinkType ? '附表匹配字段（自动对应首列）' : '附表匹配字段（值相同即返回）'}
                  </div>
                  {isMasterLinkType ? (
                    <Input
                      disabled
                      value={
                        detailPrimary
                          ? `${detailPrimary.name}（附表首列，与关联字段自动匹配）`
                          : '附表首列'
                      }
                    />
                  ) : (
                    <Select
                      filter
                      style={{ width: '100%' }}
                      placeholder="选择附表任意字段进行等值匹配"
                      value={config.detailLinkFieldId || undefined}
                      onChange={(v) =>
                        onChangeDataSource({ ...config, detailLinkFieldId: String(v || '') }, {})
                      }
                      optionList={detailFields.map((f) => ({ value: f.id, label: f.name }))}
                    />
                  )}
                </div>
              </>
            );
          })()}
        </div>
      </TabPane>

      <TabPane tab="字段显隐" itemKey="fields">
        <div className="semi-cfg-stack">
          <Input
            size="small"
            prefix={<IconSearch />}
            showClear
            placeholder="搜索字段名..."
            value={fieldSearch}
            onChange={setFieldSearch}
          />

          <div className="semi-section-hd">
            <span>左侧主表显示/隐藏列（支持排序与简称）</span>
            <Button
              size="small"
              theme="borderless"
              onClick={() =>
                onPatchConfig({
                  masterColumns: nonLinkMasterFields.map((f) => ({ fieldId: f.id, alias: '' }))
                })
              }
            >
              全显示
            </Button>
          </div>
          {renderFieldVisibilityList(
            nonLinkMasterFields,
            config.masterColumns,
            masterFieldMap,
            (next) => onPatchConfig({ masterColumns: next })
          )}

          <div className="semi-section-hd" style={{ marginTop: 8 }}>
            <span>右侧附表卡片头部与排版</span>
          </div>
          <div className="semi-grid-2">
            <div className="semi-field-row">
              <div className="semi-field-label">主表高亮标题</div>
              <Select
                size="small"
                filter
                showClear
                style={{ width: '100%' }}
                value={config.masterTitleFieldId || undefined}
                onChange={(v) => onPatchConfig({ masterTitleFieldId: String(v || '') })}
                optionList={nonLinkMasterFields.map((f) => ({ value: f.id, label: f.name }))}
              />
            </div>
            <div className="semi-field-row">
              <div className="semi-field-label">主表高亮副标题</div>
              <Select
                size="small"
                filter
                showClear
                style={{ width: '100%' }}
                value={config.masterSubFieldId || undefined}
                onChange={(v) => onPatchConfig({ masterSubFieldId: String(v || '') })}
                optionList={nonLinkMasterFields.map((f) => ({ value: f.id, label: f.name }))}
              />
            </div>
            <div className="semi-field-row">
              <div className="semi-field-label">卡片标题字段</div>
              <Select
                size="small"
                filter
                showClear
                style={{ width: '100%' }}
                value={config.detailTitleFieldId || undefined}
                onChange={(v) => onPatchConfig({ detailTitleFieldId: String(v || '') })}
                optionList={nonLinkDetailFields.map((f) => ({ value: f.id, label: f.name }))}
              />
            </div>
            <div className="semi-field-row">
              <div className="semi-field-label">卡片状态标签</div>
              <Select
                size="small"
                filter
                showClear
                style={{ width: '100%' }}
                value={config.detailTagFieldId || undefined}
                onChange={(v) => onPatchConfig({ detailTagFieldId: String(v || '') })}
                optionList={nonLinkDetailFields.map((f) => ({ value: f.id, label: f.name }))}
              />
            </div>
          </div>

          <div className="semi-field-row">
            <div className="semi-field-label">卡片每行横向展示列数</div>
            <Select
              size="small"
              style={{ width: '100%' }}
              value={config.detailGridColumns || 4}
              onChange={(v) =>
                onPatchConfig({ detailGridColumns: (Number(v) as 2 | 3 | 4) || 4 })
              }
              optionList={[
                { value: 4, label: '4 列横向并排（紧凑推荐）' },
                { value: 3, label: '3 列横向并排' },
                { value: 2, label: '2 列横向并排' }
              ]}
            />
          </div>

          {checkboxDetailFields.length > 0 && (
            <div className="semi-field-row">
              <div className="semi-field-label">卡片快捷勾选框（可直接回写表格）</div>
              <Select
                size="small"
                showClear
                style={{ width: '100%' }}
                placeholder="不启用"
                value={config.detailCheckboxFieldId || undefined}
                onChange={(v) => onPatchConfig({ detailCheckboxFieldId: String(v || '') })}
                optionList={checkboxDetailFields.map((f) => ({ value: f.id, label: f.name }))}
              />
            </div>
          )}

          <div className="semi-section-hd" style={{ marginTop: 8 }}>
            <span>右侧附表卡片正文显隐字段</span>
            <Button
              size="small"
              theme="borderless"
              onClick={() =>
                onPatchConfig({
                  detailFields: nonLinkDetailFields.map((f) => ({ fieldId: f.id, alias: '' }))
                })
              }
            >
              全显示
            </Button>
          </div>
          {renderFieldVisibilityList(
            nonLinkDetailFields,
            config.detailFields,
            detailFieldMap,
            (next) => onPatchConfig({ detailFields: next })
          )}
        </div>
      </TabPane>

      <TabPane tab="筛选与按钮" itemKey="filters">
        <div className="semi-cfg-stack">
          <div className="semi-section-hd">
            <span>右侧新增按钮</span>
            <Switch
              size="small"
              checked={config.enableAddDetail}
              onChange={(checked) => onPatchConfig({ enableAddDetail: checked })}
            />
          </div>

          {config.enableAddDetail && (
            <>
              <div className="semi-field-row">
                <div className="semi-field-label">按钮显示文案（可自由设置）</div>
                <Input
                  value={config.addButtonText}
                  placeholder="例如：新增记录 / 添加跟进 / 登记明细"
                  onChange={(v) => onPatchConfig({ addButtonText: v })}
                />
              </div>
              <div className="semi-field-row">
                <div className="semi-field-label">新增弹窗可填字段</div>
                <Select
                  multiple
                  filter
                  showClear
                  maxTagCount={4}
                  style={{ width: '100%' }}
                  placeholder="选择弹窗可填字段"
                  value={config.addFormFieldIds}
                  onChange={(v) =>
                    onPatchConfig({ addFormFieldIds: Array.isArray(v) ? (v as string[]) : [] })
                  }
                  optionList={editableDetailFields.map((f) => ({ value: f.id, label: f.name }))}
                />
              </div>
            </>
          )}

          <div className="semi-section-hd" style={{ marginTop: 8 }}>
            <span>允许二次编辑附表记录</span>
            <Switch
              size="small"
              checked={config.enableEditDetail !== false}
              onChange={(checked) => onPatchConfig({ enableEditDetail: checked })}
            />
          </div>

          {config.enableEditDetail !== false && (
            <div className="semi-field-row">
              <div className="semi-section-hd" style={{ fontWeight: 500 }}>
                <span className="semi-field-label">可编辑字段（未勾选则只读）</span>
                <Button
                  size="small"
                  theme="borderless"
                  onClick={() =>
                    onPatchConfig({
                      editableDetailFieldIds: editableDetailFields.map((f) => f.id)
                    })
                  }
                >
                  全选
                </Button>
              </div>
              <Select
                multiple
                filter
                showClear
                maxTagCount={4}
                style={{ width: '100%' }}
                placeholder="选择允许二次编辑的字段"
                value={config.editableDetailFieldIds || []}
                onChange={(v) =>
                  onPatchConfig({
                    editableDetailFieldIds: Array.isArray(v) ? (v as string[]) : []
                  })
                }
                optionList={editableDetailFields.map((f) => ({ value: f.id, label: f.name }))}
              />
              <Typography.Text type="tertiary" size="small" style={{ lineHeight: 1.4 }}>
                卡片右上角点击铅笔图标即可修改；未勾选的字段保持只读，同时同步飞书应用的数据权限。
              </Typography.Text>
            </div>
          )}

          <div className="semi-section-hd" style={{ marginTop: 8 }}>
            <span>工具栏快捷筛选与查找范围</span>
          </div>

          <div className="semi-field-row">
            <div className="semi-field-label">快捷下拉筛选字段（显示在顶部栏）</div>
            <Select
              multiple
              filter
              showClear
              maxTagCount={4}
              style={{ width: '100%' }}
              placeholder="选择常用筛选字段"
              value={config.filterFieldIds}
              onChange={(v) =>
                onPatchConfig({ filterFieldIds: Array.isArray(v) ? (v as string[]) : [] })
              }
              optionList={nonLinkMasterFields.map((f) => ({ value: f.id, label: f.name }))}
            />
          </div>

          <div className="semi-field-row">
            <div className="semi-field-label">查找/搜索覆盖的主表字段</div>
            <Select
              multiple
              filter
              showClear
              maxTagCount={4}
              style={{ width: '100%' }}
              placeholder="默认全部显示字段"
              value={config.searchFieldIds}
              onChange={(v) =>
                onPatchConfig({ searchFieldIds: Array.isArray(v) ? (v as string[]) : [] })
              }
              optionList={nonLinkMasterFields.map((f) => ({ value: f.id, label: f.name }))}
            />
          </div>

          <div className="semi-field-row">
            <div className="semi-field-label">关联附表搜索字段（选填）</div>
            <Select
              multiple
              filter
              showClear
              maxTagCount={4}
              style={{ width: '100%' }}
              placeholder="留空则不显示附表搜索"
              value={config.detailSearchFieldIds}
              onChange={(v) =>
                onPatchConfig({ detailSearchFieldIds: Array.isArray(v) ? (v as string[]) : [] })
              }
              optionList={nonLinkDetailFields.map((f) => ({ value: f.id, label: f.name }))}
            />
          </div>

          <div className="semi-section-hd" style={{ marginTop: 4 }}>
            <span>显示“是否有关联记录”快捷筛选</span>
            <Switch
              size="small"
              checked={config.enableLinkedFilter}
              onChange={(checked) => onPatchConfig({ enableLinkedFilter: checked })}
            />
          </div>
          {config.enableLinkedFilter && (
            <Input
              size="small"
              value={config.linkedFilterLabel}
              placeholder="例如：关联状态"
              onChange={(v) => onPatchConfig({ linkedFilterLabel: v })}
            />
          )}
        </div>
      </TabPane>
    </Tabs>
  );
};
