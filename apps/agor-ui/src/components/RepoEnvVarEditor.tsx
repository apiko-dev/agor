import type { RepoEnvVarMetadata } from '@agor-live/client';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Input, Select, Space, Table, Tooltip, Typography } from 'antd';
import { useLayoutEffect, useMemo, useState } from 'react';
import { useAuthorityOperationGuard } from '@/hooks/useAuthorityOperationGuard';
import { type ActionErrorCopy, describeActionError } from '@/utils/connectionErrors';
import { ActionErrorNotice } from './CompactNotice';
import { Tag } from './Tag';

const { Text } = Typography;

export interface RepoEnvVarRepoOption {
  repoId: string;
  label: string;
}

export interface RepoEnvVarEditorProps {
  /** Names of the user's per-repo vars, keyed by repo id (no values). */
  repoEnvVars: Record<string, Record<string, RepoEnvVarMetadata>>;
  repos: RepoEnvVarRepoOption[];
  onSave: (repoId: string, key: string, value: string) => Promise<void>;
  onDelete: (repoId: string, key: string) => Promise<void>;
  /** Loading flags keyed by {@link repoEnvVarRowKey}. */
  loading?: Record<string, boolean>;
  disabled?: boolean;
  identityKey: string | null;
  operationScope: readonly unknown[] | null;
}

export const repoEnvVarRowKey = (repoId: string, key: string) => `${repoId}:${key}`;

type Row = { rowKey: string; repoId: string; repoLabel: string; key: string };

export const RepoEnvVarEditor: React.FC<RepoEnvVarEditorProps> = ({
  repoEnvVars,
  repos,
  onSave,
  onDelete,
  loading = {},
  disabled = false,
  identityKey,
  operationScope,
}) => {
  const [newRepoId, setNewRepoId] = useState<string | undefined>();
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [editingRowKey, setEditingRowKey] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [error, setError] = useState<ActionErrorCopy | null>(null);
  const operationGuard = useAuthorityOperationGuard(operationScope);

  // biome-ignore lint/correctness/useExhaustiveDependencies: identityKey is the caller-private draft lifecycle key
  useLayoutEffect(() => {
    setNewRepoId(undefined);
    setNewKey('');
    setNewValue('');
    setEditingRowKey(null);
    setEditingValue('');
    setError(null);
  }, [identityKey]);

  const run = async (verb: string, work: () => Promise<void>, onDone?: () => void) => {
    const operation = operationGuard.begin();
    if (!operation.isCurrent()) return;
    try {
      setError(null);
      await work();
      if (operation.isCurrent()) onDone?.();
    } catch (err) {
      if (operation.isCurrent()) setError(describeActionError(verb, err, { idempotent: true }));
    }
  };

  const handleAdd = () => {
    if (!newRepoId || !newKey.trim() || !newValue.trim()) return;
    void run(
      'save the variable',
      () => onSave(newRepoId, newKey.trim(), newValue.trim()),
      () => {
        setNewKey('');
        setNewValue('');
      }
    );
  };

  const handleUpdate = (row: Row) => {
    if (!editingValue.trim()) return;
    void run(
      'save the variable',
      () => onSave(row.repoId, row.key, editingValue.trim()),
      () => {
        setEditingRowKey(null);
        setEditingValue('');
      }
    );
  };

  const repoLabelById = useMemo(
    () => new Map(repos.map((repo) => [repo.repoId, repo.label])),
    [repos]
  );

  const dataSource: Row[] = useMemo(
    () =>
      Object.entries(repoEnvVars)
        .flatMap(([repoId, vars]) =>
          Object.keys(vars).map((key) => ({
            rowKey: repoEnvVarRowKey(repoId, key),
            repoId,
            repoLabel: repoLabelById.get(repoId) ?? repoId,
            key,
          }))
        )
        .sort(
          (a, b) =>
            a.repoLabel.localeCompare(b.repoLabel, undefined, { sensitivity: 'base' }) ||
            a.key.localeCompare(b.key, undefined, { sensitivity: 'base' })
        ),
    [repoEnvVars, repoLabelById]
  );

  const columns = [
    {
      title: 'Repository',
      dataIndex: 'repoLabel',
      key: 'repo',
      width: '25%',
      ellipsis: true,
    },
    {
      title: 'Variable Name',
      dataIndex: 'key',
      key: 'key',
      width: '25%',
      ellipsis: true,
      render: (key: string) => <code>{key}</code>,
    },
    {
      title: 'Value',
      key: 'value',
      render: (_: unknown, row: Row) =>
        editingRowKey === row.rowKey ? (
          <Space.Compact style={{ width: '100%' }}>
            <Input.Password
              placeholder="Enter new value"
              value={editingValue}
              onChange={(e) => setEditingValue(e.target.value)}
              onPressEnter={() => handleUpdate(row)}
              autoFocus
              disabled={disabled}
              style={{ flex: 1, minWidth: 160 }}
            />
            <Button
              type="primary"
              onClick={() => handleUpdate(row)}
              loading={loading[row.rowKey]}
              disabled={disabled || !editingValue.trim()}
            >
              Save
            </Button>
            <Button onClick={() => setEditingRowKey(null)} disabled={disabled}>
              Cancel
            </Button>
          </Space.Compact>
        ) : (
          <Space>
            <Tag color="success">Set (encrypted)</Tag>
            <Button
              type="link"
              size="small"
              onClick={() => {
                setEditingRowKey(row.rowKey);
                setEditingValue('');
              }}
              disabled={disabled}
            >
              Update
            </Button>
          </Space>
        ),
    },
    {
      title: 'Actions',
      key: 'actions',
      width: 72,
      align: 'center' as const,
      render: (_: unknown, row: Row) => (
        <Tooltip title="Delete">
          <Button
            danger
            type="text"
            size="small"
            icon={<DeleteOutlined />}
            onClick={() => void run('delete the variable', () => onDelete(row.repoId, row.key))}
            loading={loading[row.rowKey]}
            disabled={disabled}
            aria-label={`Delete ${row.key} for ${row.repoLabel}`}
          />
        </Tooltip>
      ),
    },
  ];

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Text type="secondary">
        Repository variables are private to you and apply only to sessions, terminals, and
        environment commands on branches of that repository. There they override a variable of the
        same name above.
      </Text>

      {error && <ActionErrorNotice error={error} />}

      <Table
        rowKey="rowKey"
        columns={columns}
        dataSource={dataSource}
        pagination={false}
        size="small"
        locale={{ emptyText: 'No repository variables configured' }}
        style={{ width: '100%' }}
      />

      <Space orientation="vertical" size="small" style={{ width: '100%' }}>
        <Text strong>Add Repository Variable</Text>
        <Space.Compact style={{ width: '100%' }}>
          <Select<string>
            showSearch
            optionFilterProp="label"
            placeholder="Repository"
            value={newRepoId}
            onChange={setNewRepoId}
            style={{ width: '25%' }}
            disabled={disabled}
            options={repos.map((repo) => ({ value: repo.repoId, label: repo.label }))}
          />
          <Input
            placeholder="Name (e.g., DATABASE_URL)"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            onPressEnter={handleAdd}
            style={{ width: '25%' }}
            disabled={disabled}
          />
          <Input.Password
            placeholder="Value for this repository"
            value={newValue}
            onChange={(e) => setNewValue(e.target.value)}
            onPressEnter={handleAdd}
            style={{ flex: 1 }}
            disabled={disabled}
          />
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={handleAdd}
            disabled={disabled || !newRepoId || !newKey.trim() || !newValue.trim()}
          >
            Add to repo
          </Button>
        </Space.Compact>
      </Space>
    </Space>
  );
};
