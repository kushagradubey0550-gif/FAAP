import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Comment, ReportReason } from '../api/types';
import { ActionSheet, type SheetOption } from '../components/ActionSheet';
import type { TextInputHandle } from '../components/Form';
import { EmptyState, ErrorState } from '../components/StateViews';
import type { ScreenProps } from '../navigation/types';
import { deleteComment, flatten, postComment, reportComment, setBlocked, useComments, useReplies } from '../services/engagement';
import { useAuth } from '../store/auth';
import { font, makeStyles, radius, spacing, useColors } from '../theme';
import { initials, timeAgo } from '../utils/format';

const MAX_LENGTH = 1000;
const REASONS: { reason: ReportReason; label: string }[] = [
  { reason: 'spam', label: 'Spam or advertising' },
  { reason: 'abuse', label: 'Harassment or hate' },
  { reason: 'spoiler', label: 'Spoiler' },
  { reason: 'other', label: 'Something else' },
];

type Sheet = { title?: string; options: SheetOption[] } | null;

/** Comments for one episode: newest first, one level of replies, report / block / delete. */
export function CommentsScreen({ route, navigation }: ScreenProps<'Comments'>) {
  const { episodeId } = route.params;
  const styles = useStyles();
  const c = useColors();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const keyboardOpen = useAndroidKeyboardOpen();
  // On Android (edge-to-edge) the bottom inset stays behind the open keyboard, so add a gap on top of it.
  const composerBottom = keyboardOpen ? insets.bottom + spacing.sm : Math.max(insets.bottom, spacing.sm);
  const signedIn = useAuth((s) => !!s.refreshToken);
  const comments = useComments(episodeId);
  const items = flatten(comments.data);

  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [sending, setSending] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [openThreads, setOpenThreads] = useState<Record<string, boolean>>({});
  const input = useRef<TextInputHandle>(null);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const posted = await postComment(qc, episodeId, body, replyTo?.id);
      setText('');
      if (posted.parentId) setOpenThreads((t) => ({ ...t, [posted.parentId!]: true }));
      setReplyTo(null);
      input.current?.blur();
    } catch (err) {
      Alert.alert("Couldn't post", (err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const startReply = useCallback((comment: Comment) => {
    setReplyTo(comment);
    input.current?.focus();
  }, []);

  const openMenu = useCallback(
    (comment: Comment) => {
      const name = comment.user?.name ?? 'this reader';
      const options: SheetOption[] = [];
      if (comment.canDelete) {
        options.push({
          label: 'Delete',
          destructive: true,
          onPress: () =>
            Alert.alert('Delete comment?', comment.replyCount ? 'Its replies are deleted too.' : undefined, [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Delete',
                style: 'destructive',
                onPress: () => deleteComment(qc, comment).catch((e: Error) => Alert.alert("Couldn't delete", e.message)),
              },
            ]),
        });
      }
      if (!comment.isMine && signedIn) {
        options.push({
          label: 'Report…',
          onPress: () =>
            setSheet({
              title: 'Why are you reporting this comment?',
              options: REASONS.map((r) => ({
                label: r.label,
                onPress: () =>
                  reportComment(comment.id, r.reason)
                    .then(() => Alert.alert('Thanks for reporting', 'A moderator will review it.'))
                    .catch((e: Error) => Alert.alert("Couldn't report", e.message)),
              })),
            }),
        });
        if (comment.user) {
          const userId = comment.user.id;
          options.push({
            label: `Block ${name}`,
            destructive: true,
            onPress: () =>
              Alert.alert(`Block ${name}?`, "You won't see their comments anymore. You can unblock them in Profile → Blocked users.", [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Block',
                  style: 'destructive',
                  onPress: () => setBlocked(qc, userId, true).catch((e: Error) => Alert.alert("Couldn't block", e.message)),
                },
              ]),
          });
        }
      }
      if (!signedIn) {
        options.push({ label: 'Sign in to report or block', onPress: () => navigation.navigate('Login') });
      }
      setSheet({ options });
    },
    [qc, signedIn, navigation],
  );

  const renderItem = useCallback(
    ({ item }: { item: Comment }) => (
      <View style={styles.thread}>
        <CommentView comment={item} onReply={signedIn ? startReply : undefined} onMenu={openMenu} />
        {item.replyCount > 0 && (
          <Thread
            episodeId={episodeId}
            parent={item}
            open={!!openThreads[item.id]}
            onToggle={() => setOpenThreads((t) => ({ ...t, [item.id]: !t[item.id] }))}
            onReply={signedIn ? startReply : undefined}
            onMenu={openMenu}
          />
        )}
      </View>
    ),
    [episodeId, openThreads, openMenu, signedIn, startReply, styles.thread],
  );

  let body: React.ReactNode;
  if (comments.isError && !items.length) {
    body = <ErrorState message={comments.error.message} onRetry={() => void comments.refetch()} />;
  } else {
    body = (
      <FlatList
        data={items}
        keyExtractor={(i) => i.id}
        renderItem={renderItem}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        onEndReached={() => comments.hasNextPage && !comments.isFetchingNextPage && void comments.fetchNextPage()}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl
            refreshing={comments.isRefetching && !comments.isFetchingNextPage}
            onRefresh={() => void comments.refetch()}
            tintColor={c.accent}
            colors={[c.accent]}
          />
        }
        ListEmptyComponent={
          comments.isPending ? (
            <ActivityIndicator color={c.accent} style={{ marginTop: spacing.xxl }} />
          ) : (
            <EmptyState title="No comments yet" body="Start the conversation." emoji="💬" />
          )
        }
        ListFooterComponent={comments.isFetchingNextPage ? <ActivityIndicator color={c.accent} /> : undefined}
      />
    );
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={insets.top + 44}>
      {body}
      {signedIn ? (
        <View style={[styles.composer, { paddingBottom: composerBottom }]}>
          {replyTo && (
            <View style={styles.replying}>
              <Text style={styles.replyingText} numberOfLines={1}>
                Replying to <Text style={styles.bold}>{replyTo.user?.name ?? 'comment'}</Text>
              </Text>
              <Pressable onPress={() => setReplyTo(null)} hitSlop={10} accessibilityLabel="Cancel reply">
                <Ionicons name="close" size={18} color={c.textMuted} />
              </Pressable>
            </View>
          )}
          <View style={styles.inputRow}>
            <TextInput
              ref={input}
              style={styles.input}
              value={text}
              onChangeText={setText}
              placeholder={replyTo ? 'Write a reply…' : 'Add a comment…'}
              placeholderTextColor={c.textFaint}
              multiline
              maxLength={MAX_LENGTH}
            />
            <Pressable
              onPress={send}
              disabled={!text.trim() || sending}
              style={({ pressed }) => [styles.send, (!text.trim() || sending) && styles.sendDisabled, pressed && { opacity: 0.8 }]}
              accessibilityLabel="Post comment"
            >
              {sending ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="arrow-up" size={20} color="#fff" />}
            </Pressable>
          </View>
          {text.length > MAX_LENGTH - 100 && <Text style={styles.counter}>{MAX_LENGTH - text.length} characters left</Text>}
        </View>
      ) : (
        <Pressable
          onPress={() => navigation.navigate('Login')}
          style={[styles.composer, styles.signIn, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}
        >
          <Text style={styles.signInText}>Sign in to join the conversation</Text>
        </Pressable>
      )}
      <ActionSheet visible={!!sheet} title={sheet?.title} options={sheet?.options ?? []} onClose={() => setSheet(null)} />
    </KeyboardAvoidingView>
  );
}

function Thread(props: {
  episodeId: string;
  parent: Comment;
  open: boolean;
  onToggle: () => void;
  onReply?: (c: Comment) => void;
  onMenu: (c: Comment) => void;
}) {
  const styles = useStyles();
  const c = useColors();
  const replies = useReplies(props.episodeId, props.parent.id, props.open);
  const list = flatten(replies.data);
  const n = props.parent.replyCount;
  return (
    <View style={styles.replies}>
      <Pressable onPress={props.onToggle} hitSlop={6} style={styles.toggle}>
        <View style={styles.toggleLine} />
        <Text style={styles.toggleText}>{props.open ? 'Hide replies' : `View ${n} repl${n === 1 ? 'y' : 'ies'}`}</Text>
      </Pressable>
      {props.open &&
        (replies.isPending ? (
          <ActivityIndicator color={c.accent} style={{ alignSelf: 'flex-start', marginLeft: spacing.xl }} />
        ) : (
          list.map((r) => <CommentView key={r.id} comment={r} reply onReply={props.onReply} onMenu={props.onMenu} />)
        ))}
      {props.open && replies.hasNextPage && (
        <Pressable onPress={() => void replies.fetchNextPage()} style={styles.toggle}>
          <Text style={styles.toggleText}>More replies</Text>
        </Pressable>
      )}
    </View>
  );
}

function CommentView(props: { comment: Comment; reply?: boolean; onReply?: (c: Comment) => void; onMenu: (c: Comment) => void }) {
  const styles = useStyles();
  const c = useColors();
  const { comment } = props;
  const name = comment.user?.name ?? 'Deleted account';
  if (comment.deleted) {
    return (
      <View style={[styles.comment, props.reply && styles.reply]}>
        <View style={[styles.avatar, styles.avatarDeleted, props.reply && styles.avatarSmall]}>
          <Ionicons name="trash-outline" size={16} color={c.textFaint} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.deletedText}>Comment deleted</Text>
          {props.onReply && (
            <View style={styles.actions}>
              <Pressable onPress={() => props.onReply!(comment)} hitSlop={8}>
                <Text style={styles.actionText}>Reply</Text>
              </Pressable>
            </View>
          )}
        </View>
      </View>
    );
  }
  return (
    <View style={[styles.comment, props.reply && styles.reply]}>
      <View style={[styles.avatar, props.reply && styles.avatarSmall]}>
        <Text style={styles.avatarText}>{initials(name)}</Text>
      </View>
      <View style={styles.flex}>
        <View style={styles.headRow}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
            {comment.isMine ? <Text style={styles.you}> · you</Text> : null}
          </Text>
          <Text style={styles.time}>{timeAgo(new Date(comment.createdAt).getTime())}</Text>
        </View>
        <Text style={styles.text}>{comment.text}</Text>
        <View style={styles.actions}>
          {props.onReply && (
            <Pressable onPress={() => props.onReply!(comment)} hitSlop={8}>
              <Text style={styles.actionText}>Reply</Text>
            </Pressable>
          )}
          <View style={styles.flex} />
          <Pressable onPress={() => props.onMenu(comment)} hitSlop={10} accessibilityLabel="More actions">
            <Ionicons name="ellipsis-horizontal" size={18} color={c.textMuted} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function useAndroidKeyboardOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return open;
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    flex: { flex: 1 },
    list: { paddingVertical: spacing.sm, flexGrow: 1 },
    thread: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border, paddingBottom: spacing.sm },
    comment: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.md },
    reply: { paddingLeft: spacing.lg + 44, paddingTop: spacing.sm },
    avatar: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: c.accentSoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatarSmall: { width: 26, height: 26, borderRadius: 13 },
    avatarDeleted: { backgroundColor: c.surfaceAlt },
    deletedText: { color: c.textMuted, fontSize: font.md, fontStyle: 'italic', marginTop: 6 },
    avatarText: { color: c.accent, fontSize: font.xs, fontWeight: '800' },
    headRow: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
    name: { color: c.text, fontSize: font.sm, fontWeight: '700', flexShrink: 1 },
    you: { color: c.textMuted, fontWeight: '400' },
    time: { color: c.textFaint, fontSize: font.xs },
    text: { color: c.text, fontSize: font.md, lineHeight: 21, marginTop: 2 },
    actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, marginTop: spacing.xs },
    actionText: { color: c.textMuted, fontSize: font.sm, fontWeight: '700' },
    replies: { gap: spacing.xs },
    toggle: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingLeft: spacing.lg + 46, paddingVertical: spacing.xs },
    toggleLine: { width: 20, height: 1, backgroundColor: c.border },
    toggleText: { color: c.textMuted, fontSize: font.sm, fontWeight: '700' },
    composer: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
      backgroundColor: c.surface,
      paddingHorizontal: spacing.md,
      paddingTop: spacing.sm,
      gap: spacing.xs,
    },
    replying: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.xs },
    replyingText: { flex: 1, color: c.textMuted, fontSize: font.sm },
    bold: { fontWeight: '700', color: c.text },
    inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
    input: {
      flex: 1,
      maxHeight: 120,
      minHeight: 40,
      color: c.text,
      fontSize: font.md,
      backgroundColor: c.surfaceAlt,
      borderRadius: radius.lg,
      paddingHorizontal: spacing.md,
      paddingTop: 10,
      paddingBottom: 10,
    },
    send: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: c.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sendDisabled: { opacity: 0.4 },
    counter: { color: c.textFaint, fontSize: font.xs, textAlign: 'right' },
    signIn: { alignItems: 'center', paddingVertical: spacing.md },
    signInText: { color: c.accent, fontSize: font.md, fontWeight: '700' },
  }),
);
