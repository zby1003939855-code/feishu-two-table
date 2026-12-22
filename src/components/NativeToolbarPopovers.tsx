import React, { useMemo, useState } from 'react';
import {
  Button,
  Input,
  Radio,
  RadioGroup,
  Select,
  Switch,
  TabPane,
  Tabs,
  Typography
} from '@douyinfe/semi-ui';
import {
  IconArrowDown,
  IconArrowUp,
  IconDelete,
  IconPlus,
  IconSearch
} from '@douyinfe/semi-icons';
import {
  ColumnDisplayConfig,
  FieldOption,
  FilterOperator,
  FilterRule,
  GenericRecord,
  SortRule,
  UniversalTwoTableConfig
} from '../types';
import { LINK_FIELD_TYPES } from '../services/bitableService';

const OPERATOR_OPTIONS: Array<{ value: FilterOperator; label: string }> = [
  { value: 'contains', label: '包含' },
  { value: 'not_contains', label: '不包含' },
  { value: 'is', label: '等于' },
  { value: 'is_not', label: '不等于' },
  { value: 'is_empty', label: '为空' },
  { value: 'is_not_empty', label: '不为空' }
];

/* ========== 1. 飞书原生风格：字段显隐配置 Popover ========== */
interface FieldPopoverProps {
  masterFields: FieldOption[];
  detailFields: FieldOption[];
  config: UniversalTwoTableConfig;
  onPatchConfig: (patch: Partial<UniversalTwoTableConfig>) => void;
  onSave?: () => void;
}

export const FieldConfigPopoverContent: React.FC<FieldPopoverProps> = ({
  masterFields,
  detailFields,
  config,
  onPatchConfig,
  onSave
}) => {
  const [kw, setKw] = useState('');

  const nonLinkMaster = useMemo(
    () => masterFields.filter((f) => !LINK_FIELD_TYPES.has(f.type)),
    [masterFields]
  );
  const nonLinkDetail = useMemo(
    () => detailFields.filter((f) => !LINK_FIELD_TYPES.has(f.type)),
    [detailFields]
  );

  const renderList = (
    allFields: FieldOption[],
    visibleCols: ColumnDisplayConfig[],
    onChange: (next: ColumnDisplayConfig[]) => void
  ) => {
    const fieldMap = new Map(allFields.map((f) => [f.id, f]));
    const visibleIds = new Set(visibleCols.map((c) => c.fieldId));
    const hiddenFields = allFields.filter((f) => !visibleIds.has(f.id));
    const q = kw.trim().toLowerCase();

    const move = (idx: number, delta: -1 | 1) => {
      const target = idx + delta;
      if (target < 0 || target >= visibleCols.length) return;
      const copy = [...visibleCols];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      onChange(copy);
    };

    return (
      <div className="semi-popover-scroll">
        {visibleCols.map((col, idx) => {
          const f = fieldMap.get(col.fieldId);
          if (!f) return null;
          if (q && !f.name.toLowerCase().includes(q) && !(col.alias || '').toLowerCase().includes(q)) {
            return null;
          }
          return (
            <div key={col.fieldId} className="semi-vis-row">
              <Switch
                size="small"
                checked
                onChange={(checked) => {
                  if (!checked) onChange(visibleCols.filter((c) => c.fieldId !== col.fieldId));
                }}
              />
              <span className="semi-vis-name" title={f.name}>
                {f.name}
              </span>
              <Input
                size="small"
                style={{ width: 78 }}
                placeholder="简称"
                value={col.alias || ''}
                onChange={(v) =>
                  onChange(
                    visibleCols.map((c) => (c.fieldId === col.fieldId ? { ...c, alias: v } : c))
                  )
                }
              />
              <Button
                size="small"
                theme="borderless"
                type="tertiary"
                icon={<IconArrowUp size="small" />}
                disabled={idx === 0}
                onClick={() => move(idx, -1)}
              />
              <Button
                size="small"
                theme="borderless"
                type="tertiary"
                icon={<IconArrowDown size="small" />}
                disabled={idx === visibleCols.length - 1}
                onClick={() => move(idx, 1)}
              />
            </div>
          );
        })}

        {hiddenFields.map((f) => {
          if (q && !f.name.toLowerCase().includes(q)) return null;
          return (
            <div key={f.id} className="semi-vis-row hidden-row">
              <Switch
                size="small"
                checked={false}
                onChange={(checked) => {
                  if (checked) onChange([...visibleCols, { fieldId: f.id, alias: '' }]);
                }}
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
    <div className="semi-tool-popover" style={{ width: 340 }}>
      <div className="semi-popover-head">
        <Typography.Text strong>字段配置（展示 / 隐藏 / 简称）</Typography.Text>
        {onSave && (
          <Button size="small" theme="light" type="primary" onClick={onSave}>
            保存
          </Button>
        )}
      </div>
      <Input
        size="small"
        prefix={<IconSearch />}
        showClear
        placeholder="搜索字段..."
        value={kw}
        onChange={setKw}
        style={{ marginBottom: 8 }}
      />
      <Tabs type="line" size="small" defaultActiveKey="master">
        <TabPane tab={`主表 (${config.masterColumns.length}/${nonLinkMaster.length})`} itemKey="master">
          {renderList(nonLinkMaster, config.masterColumns, (next) =>
            onPatchConfig({ masterColumns: next })
          )}
        </TabPane>
        <TabPane tab={`附表 (${config.detailFields.length}/${nonLinkDetail.length})`} itemKey="detail">
          {renderList(nonLinkDetail, config.detailFields, (next) =>
            onPatchConfig({ detailFields: next })
          )}
        </TabPane>
      </Tabs>
    </div>
  );
};

/* ========== 2. 飞书原生风格：多条件筛选 Popover ========== */
interface FilterPopoverProps {
  masterFields: FieldOption[];
  masterRecords: GenericRecord[];
  conjunction: 'and' | 'or';
  rules: FilterRule[];
  onChangeConjunction: (c: 'and' | 'or') => void;
  onChangeRules: (rules: FilterRule[]) => void;
}

export const FilterPopoverContent: React.FC<FilterPopoverProps> = ({
  masterFields,
  masterRecords,
  conjunction,
  rules,
  onChangeConjunction,
  onChangeRules
}) => {
  const filterableFields = useMemo(
    () => masterFields.filter((f) => !LINK_FIELD_TYPES.has(f.type)),
    [masterFields]
  );

  const distinctValuesByField = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const f of filterableFields) {
      const set = new Set<string>();
      (f.options || []).forEach((o) => o.name && set.add(o.name));
      masterRecords.forEach((r) => {
        const v = r.displayMap[f.id];
        if (v) set.add(v);
      });
      map[f.id] = Array.from(set).slice(0, 80);
    }
    return map;
  }, [filterableFields, masterRecords]);

  const addRule = () => {
    const firstField = filterableFields[0]?.id || '';
    onChangeRules([
      ...rules,
      {
        id: `f_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        fieldId: firstField,
        operator: 'contains',
        value: ''
      }
    ]);
  };

  const updateRule = (id: string, patch: Partial<FilterRule>) => {
    onChangeRules(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRule = (id: string) => {
    onChangeRules(rules.filter((r) => r.id !== id));
  };

  return (
    <div className="semi-tool-popover" style={{ width: 470 }}>
      <div className="semi-popover-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Typography.Text strong>设置筛选条件</Typography.Text>
          {rules.length > 1 && (
            <Select
              size="small"
              value={conjunction}
              style={{ width: 92 }}
              onChange={(v) => onChangeConjunction(v as 'and' | 'or')}
              optionList={[
                { value: 'and', label: '且 (所有)' },
                { value: 'or', label: '或 (任一)' }
              ]}
            />
          )}
        </div>
        {rules.length > 0 && (
          <Button size="small" theme="borderless" type="danger" onClick={() => onChangeRules([])}>
            清空全部
          </Button>
        )}
      </div>

      {rules.length === 0 ? (
        <div className="semi-popover-empty">
          <Typography.Text type="tertiary" size="small">
            暂无筛选条件，点击下方按钮添加
          </Typography.Text>
        </div>
      ) : (
        <div className="semi-filter-rows">
          {rules.map((rule) => {
            const needVal = rule.operator !== 'is_empty' && rule.operator !== 'is_not_empty';
            const valueOptions = distinctValuesByField[rule.fieldId] || [];
            const useSelectVal =
              (rule.operator === 'is' || rule.operator === 'is_not') && valueOptions.length > 0;

            return (
              <div key={rule.id} className="semi-filter-row">
                <Select
                  size="small"
                  filter
                  style={{ width: 132 }}
                  value={rule.fieldId}
                  onChange={(v) => updateRule(rule.id, { fieldId: String(v || ''), value: '' })}
                  optionList={filterableFields.map((f) => ({ value: f.id, label: f.name }))}
                />
                <Select
                  size="small"
                  style={{ width: 92 }}
                  value={rule.operator}
                  onChange={(v) => updateRule(rule.id, { operator: v as FilterOperator })}
                  optionList={OPERATOR_OPTIONS}
                />
                {needVal ? (
                  useSelectVal ? (
                    <Select
                      size="small"
                      filter
                      allowCreate
                      showClear
                      style={{ flex: 1, minWidth: 130 }}
                      placeholder="选择或输入值"
                      value={rule.value || undefined}
                      onChange={(v) => updateRule(rule.id, { value: String(v || '') })}
                      optionList={valueOptions.map((o) => ({ value: o, label: o }))}
                    />
                  ) : (
                    <Input
                      size="small"
                      style={{ flex: 1, minWidth: 130 }}
                      placeholder="请输入筛选值"
                      value={rule.value}
                      onChange={(v) => updateRule(rule.id, { value: v })}
                    />
                  )
                ) : (
                  <div style={{ flex: 1 }} />
                )}
                <Button
                  size="small"
                  theme="borderless"
                  type="tertiary"
                  icon={<IconDelete size="small" />}
                  onClick={() => removeRule(rule.id)}
                />
              </div>
            );
          })}
        </div>
      )}

      <div style={{ marginTop: 10 }}>
        <Button size="small" theme="light" icon={<IconPlus />} onClick={addRule}>
          添加条件
        </Button>
      </div>
    </div>
  );
};

/* ========== 3. 飞书原生风格：排序 Popover ========== */
interface SortPopoverProps {
  masterFields: FieldOption[];
  sortRule: SortRule | null;
  onChangeSort: (next: SortRule | null) => void;
}

export const SortPopoverContent: React.FC<SortPopoverProps> = ({
  masterFields,
  sortRule,
  onChangeSort
}) => {
  const sortableFields = useMemo(
    () => masterFields.filter((f) => !LINK_FIELD_TYPES.has(f.type)),
    [masterFields]
  );

  return (
    <div className="semi-tool-popover" style={{ width: 320 }}>
      <div className="semi-popover-head">
        <Typography.Text strong>设置排序</Typography.Text>
        {sortRule && (
          <Button size="small" theme="borderless" type="danger" onClick={() => onChangeSort(null)}>
            清除排序
          </Button>
        )}
      </div>

      <div className="semi-cfg-stack">
        <Select
          size="small"
          filter
          showClear
          style={{ width: '100%' }}
          placeholder="选择排序字段"
          value={sortRule?.fieldId || undefined}
          onChange={(v) => {
            if (!v) {
              onChangeSort(null);
            } else {
              onChangeSort({ fieldId: String(v), order: sortRule?.order || 'asc' });
            }
          }}
          optionList={sortableFields.map((f) => ({ value: f.id, label: f.name }))}
        />

        {sortRule && (
          <RadioGroup
            type="button"
            buttonSize="small"
            value={sortRule.order}
            onChange={(e) => onChangeSort({ ...sortRule, order: e.target.value })}
          >
            <Radio value="asc">升序 (A → Z / 小 → 大)</Radio>
            <Radio value="desc">降序 (Z → A / 大 → 小)</Radio>
          </RadioGroup>
        )}
      </div>
    </div>
  );
};
