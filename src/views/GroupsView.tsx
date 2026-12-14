import { memo, useCallback, useLayoutEffect, useRef, useState } from "react";

import { proxyDisplayType, urlTestDelayTone } from "../api/format";
import { useStream } from "../api/stream";
import { useApi } from "../app/context";
import { showError } from "../app/errorStore";
import { usePendingValue } from "../app/hooks";
import { useI18n } from "../app/i18n";
import { Icon } from "../components/Icon";
import { PageHeader } from "../components/PageHeader";
import { StreamStates } from "../components/StreamBanner";
import { Badge, Card, IconButton, MenuItem, Spinner, useContextMenu } from "../components/ui";
import type { Group } from "../gen/daemon/started_service_pb";
import styles from "./GroupsView.module.css";
import { cx } from "../lib/cx";

export function GroupsView() {
  const api = useApi();
  const { t } = useI18n();
  const groups = useStream(api.groups);

  return (
    <div className="page">
      <PageHeader title={t("Groups")} />
      <StreamStates
        snapshot={groups}
        loaded={groups.data.loaded}
        empty={groups.data.groups.length === 0}
        emptyIcon="folder"
        emptyMessage={t("Empty groups")}
      />
      {groups.data.groups.map((group) => (
        <GroupCard key={group.tag} group={group} />
      ))}
    </div>
  );
}

function GroupCard(props: { group: Group }) {
  const api = useApi();
  const { t } = useI18n();
  const group = props.group;
  const [testing, setTesting] = useState(false);
  const [expanded, setExpandOverride] = usePendingValue(group.isExpand);
  const [selected, setPendingSelection] = usePendingValue(group.selected);
  const groupBody = useRef<HTMLDivElement>(null);
  const [itemsMounted, setItemsMounted] = useState(expanded);
  if (expanded && !itemsMounted) {
    setItemsMounted(true);
  }

  useLayoutEffect(() => {
    if (expanded || !itemsMounted || !groupBody.current) {
      return;
    }
    let cancelled = false;
    const transitions = groupBody.current.getAnimations();
    void Promise.allSettled(transitions.map((transition) => transition.finished)).then(() => {
      if (!cancelled) {
        setItemsMounted(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [expanded, itemsMounted]);

  const toggleExpand = () => {
    const next = !expanded;
    setExpandOverride(next);
    api.setGroupExpand(group.tag, next).catch(() => setExpandOverride(null));
  };

  const runURLTest = () => {
    setTesting(true);
    api
      .urlTest(group.tag)
      .catch(showError)
      .finally(() => setTesting(false));
  };

  const selectItem = useCallback((tag: string) => {
    if (!group.selectable || tag === selected) {
      return;
    }
    setPendingSelection(tag);
    api.selectOutbound(group.tag, tag).catch((error: unknown) => {
      setPendingSelection(null);
      showError(error);
    });
  }, [api, group.selectable, group.tag, selected, setPendingSelection]);

  return (
    <div className={cx(styles.groupCard, itemsMounted && styles.expanded)}>
      <Card
        title={
          <>
            {group.tag}
            <span style={{ marginLeft: 8, color: "var(--text-faint)", fontWeight: 500 }}>
              {proxyDisplayType(group.type)}
            </span>
          </>
        }
        actions={
          <>
            <Badge>{group.items.length}</Badge>
            <IconButton
              className={styles.groupTest}
              title={t("URL test")}
              onClick={runURLTest}
              disabled={testing}
            >
              {testing ? <Spinner /> : <Icon name="speed" />}
            </IconButton>
            <IconButton
              className={styles.groupToggle}
              title={expanded ? t("Collapse") : t("Expand")}
              aria-expanded={expanded}
              onClick={toggleExpand}
            >
              <Icon name="expand_more" />
              <Icon name="expand_less" />
            </IconButton>
          </>
        }
      >
        <div ref={groupBody} className={cx(styles.groupBody, expanded && styles.expanded)}>
          <button
            type="button"
            className={styles.groupDots}
            inert={expanded}
            aria-label={t("Expand")}
            onClick={toggleExpand}
          >
            {group.items.map((item) => {
              const tone = item.urlTestDelay > 0 ? urlTestDelayTone(item.urlTestDelay) : "";
              return (
                <span
                  key={item.tag}
                  className={cx(styles.groupDot, styles[tone], item.tag === selected && styles.selected)}
                  title={`${item.tag}${item.urlTestDelay > 0 ? ` (${item.urlTestDelay}ms)` : ""}`}
                />
              );
            })}
          </button>
          <div className={styles.groupItems} inert={!expanded}>
            {itemsMounted && group.items.map((item) => (
              <GroupItemCard
                key={item.tag}
                tag={item.tag}
                type={item.type}
                delay={item.urlTestDelay}
                selected={item.tag === selected}
                onSelect={selectItem}
              />
            ))}
          </div>
        </div>
      </Card>
    </div>
  );
}

const GroupItemCard = memo(function GroupItemCard(props: {
  tag: string;
  type: string;
  delay: number;
  selected: boolean;
  onSelect: (tag: string) => void;
}) {
  const api = useApi();
  const { t } = useI18n();
  const { tag, type, delay } = props;
  const menu = useContextMenu(
    <>
      <div className={styles.itemMenuTag}>{tag}</div>
      <MenuItem icon="speed" onSelect={() => api.urlTest(tag).catch(showError)}>
        {t("URL test")}
      </MenuItem>
    </>,
  );

  return (
    <>
      <button
        type="button"
        className={cx(styles.groupItem, props.selected && styles.selected)}
        title={tag}
        onClick={() => props.onSelect(tag)}
        {...menu.triggerProps}
      >
        <span className={styles.itemTag}>{tag}</span>
        <span className={styles.itemMeta}>
          <span>{proxyDisplayType(type)}</span>
          {delay > 0 && (
            <span className={cx(styles.delayText, styles[urlTestDelayTone(delay)])}>
              {delay}ms
            </span>
          )}
        </span>
      </button>
      {menu.element}
    </>
  );
});
