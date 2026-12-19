import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import {
  appendAiConversationMessage,
  createAiConversation,
  getProblemById,
  listAiConversationMessages,
  listAiConversations,
  softDeleteAiConversation,
  type AiConversationMessageRecord,
  type AiConversationRecord,
} from '../../data/database/repository';
import { buildCloudRequestOptions } from '../../feature/artificial_intelligence/cloudConfiguration';
import {
  buildExplanationConversation,
  type ChatCompletionMessage,
} from '../../feature/artificial_intelligence/streamingChat';
import {
  startStreamingChatCompletion,
  type StreamingChatSession,
} from '../../feature/artificial_intelligence/streamingClient';
import {
  ActionButton,
  Card,
  CircularPageHeader,
  CompactButton,
  MessageText,
  SectionTitle,
  StatusLine,
  TextField,
  usePalette,
} from '../components';
import { applicationStyles } from '../styles';

interface AiChatScreenProps {
  isDarkMode: boolean;
  problemIdentifier: string;
  conversationIdentifier: string | null;
  /** 由导航栈按真实来处生成的返回目标文案。 */
  backLabel: string;
  onBack: () => void;
  onMessage: (message: string) => void;
}

export default function AiChatScreen({
  isDarkMode,
  problemIdentifier,
  conversationIdentifier,
  backLabel,
  onBack,
  onMessage,
}: AiChatScreenProps) {
  const palette = usePalette(isDarkMode);
  const [activeConversationIdentifier, setActiveConversationIdentifier] =
    useState<string | null>(conversationIdentifier);
  const [conversations, setConversations] = useState<AiConversationRecord[]>(
    [],
  );
  const [messages, setMessages] = useState<AiConversationMessageRecord[]>([]);
  const [question, setQuestion] = useState('');
  const [streamingText, setStreamingText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [localMessage, setLocalMessage] = useState<string | null>(null);
  const [problemStem, setProblemStem] = useState('');
  const sessionRef = useRef<StreamingChatSession | null>(null);
  const streamingTextRef = useRef('');
  const isMountedRef = useRef(true);

  const loadConversations = useCallback(() => {
    setConversations(listAiConversations(problemIdentifier));
  }, [problemIdentifier]);

  const loadMessages = useCallback((identifier: string | null) => {
    setMessages(
      identifier === null ? [] : listAiConversationMessages(identifier),
    );
  }, []);

  useEffect(() => {
    try {
      loadConversations();
      loadMessages(conversationIdentifier);
      setProblemStem(
        getProblemById(problemIdentifier)?.stemText.slice(0, 120) ?? '',
      );
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取会话失败');
    }
  }, [
    conversationIdentifier,
    loadConversations,
    loadMessages,
    onMessage,
    problemIdentifier,
  ]);

  useEffect(
    () => () => {
      isMountedRef.current = false;
      sessionRef.current?.abort();
    },
    [],
  );

  const handleSelectConversation = useCallback(
    (identifier: string) => {
      sessionRef.current?.abort();
      setActiveConversationIdentifier(identifier);
      setStreamingText('');
      streamingTextRef.current = '';
      setIsStreaming(false);
      loadMessages(identifier);
      setLocalMessage('已恢复历史会话，可以继续追问');
    },
    [loadMessages],
  );

  const handleDeleteConversation = useCallback(
    (identifier: string) => {
      Alert.alert(
        '删除这次问答？',
        '会话里的提问与讲解会一起删掉，题目本身不受影响。',
        [
          { text: '取消', style: 'cancel' },
          {
            text: '删除',
            style: 'destructive',
            onPress: () => {
              softDeleteAiConversation(identifier);
              if (activeConversationIdentifier === identifier) {
                setActiveConversationIdentifier(null);
                loadMessages(null);
              }
              loadConversations();
              setLocalMessage('会话已删除');
            },
          },
        ],
      );
    },
    [activeConversationIdentifier, loadConversations, loadMessages],
  );

  const handleSend = useCallback(async () => {
    const trimmedQuestion = question.trim();
    if (trimmedQuestion.length === 0 || isStreaming) {
      return;
    }
    let activeIdentifier: string | null = null;
    setQuestion('');
    setLocalMessage(null);
    setStreamingText('');
    streamingTextRef.current = '';

    try {
      const detail = getProblemById(problemIdentifier);
      if (detail === null) {
        throw new Error('题目不存在或已删除');
      }
      const options = await buildCloudRequestOptions();
      const previousMessages =
        activeConversationIdentifier === null
          ? []
          : listAiConversationMessages(activeConversationIdentifier);
      const history: ChatCompletionMessage[] = previousMessages.map(entry => ({
        role: entry.role,
        content: entry.content,
      }));

      activeIdentifier =
        activeConversationIdentifier ??
        createAiConversation(
          problemIdentifier,
          trimmedQuestion.slice(0, 24),
        );
      setActiveConversationIdentifier(activeIdentifier);
      appendAiConversationMessage(activeIdentifier, 'user', trimmedQuestion);
      loadMessages(activeIdentifier);

      const requestMessages = buildExplanationConversation(
        {
          stemText: detail.stemText,
          answer: detail.answer,
          analysis: detail.analysis,
          errorCause: detail.errorCause,
          stepByStepSolution: detail.stepByStepSolution,
          knowledgePoints: detail.knowledgePoints,
        },
        history,
        trimmedQuestion,
      );

      setIsStreaming(true);
      const session = startStreamingChatCompletion(
        options,
        requestMessages,
        accumulatedText => {
          streamingTextRef.current = accumulatedText;
          setStreamingText(accumulatedText);
        },
      );
      sessionRef.current = session;
      const result = await session.promise;
      sessionRef.current = null;
      setIsStreaming(false);

      if (result.content.length > 0) {
        appendAiConversationMessage(
          activeIdentifier,
          'assistant',
          result.content,
        );
      }
      setStreamingText('');
      streamingTextRef.current = '';
      if (!isMountedRef.current) {
        return;
      }
      loadMessages(activeIdentifier);
      loadConversations();
      setLocalMessage(
        result.isStreaming
          ? '流式讲解完成，已写入本机会话'
          : '服务未返回分块，已降级为一次性回答',
      );
    } catch (error) {
      sessionRef.current = null;
      // 失败发生在会话创建之前时，用户的问题还没落库，要放回输入框让他改后重发。
      if (activeIdentifier === null && isMountedRef.current) {
        setQuestion(trimmedQuestion);
      }
      if (!isMountedRef.current) {
        return;
      }
      setIsStreaming(false);
      const partialText = streamingTextRef.current.trim();
      if (activeIdentifier !== null && partialText.length > 0) {
        appendAiConversationMessage(
          activeIdentifier,
          'assistant',
          `${partialText}\n\n（生成已中断，已保留已生成的部分）`,
        );
        loadMessages(activeIdentifier);
      }
      setStreamingText('');
      streamingTextRef.current = '';
      loadConversations();
      setLocalMessage(
        error instanceof Error ? error.message : '流式讲解失败',
      );
    }
  }, [
    activeConversationIdentifier,
    isStreaming,
    loadConversations,
    loadMessages,
    problemIdentifier,
    question,
  ]);

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <CircularPageHeader
        title="AI 讲解对话"
        subtitle="流式讲解 · 会话可中断恢复"
        backLabel={backLabel}
        onBack={onBack}
        isDarkMode={isDarkMode}
      />
      <Card isDarkMode={isDarkMode}>
        <StatusLine
          label="题目上下文"
          value={problemStem || '读取中'}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="当前会话"
          value={activeConversationIdentifier === null ? '新会话' : '历史会话'}
          isDarkMode={isDarkMode}
        />
        <MessageText isDarkMode={isDarkMode}>
          通过 SSE 流式返回讲解；会话与已生成文字保存在本机，中断后可继续追问。对话内容会发送给你配置的云端模型。
        </MessageText>
      </Card>

      <SectionTitle isDarkMode={isDarkMode}>
        {`历史会话（${conversations.length}）`}
      </SectionTitle>
      {conversations.length === 0 ? (
        <MessageText isDarkMode={isDarkMode}>
          还没有会话。发第一条问题后会自动创建。
        </MessageText>
      ) : (
        conversations.map(conversation => (
          <Card key={conversation.identifier} isDarkMode={isDarkMode}>
            <Text style={[applicationStyles.label, { color: palette.text }]}>
              {conversation.title}
            </Text>
            <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
              {`${conversation.messageCount} 条消息 · ${new Date(conversation.updatedAt).toLocaleString()}`}
            </Text>
            <View style={applicationStyles.compactButtonRow}>
              <CompactButton
                label="继续这个会话"
                onPress={() =>
                  handleSelectConversation(conversation.identifier)
                }
                isDarkMode={isDarkMode}
                isActive={
                  activeConversationIdentifier === conversation.identifier
                }
              />
              <CompactButton
                label="删除"
                onPress={() =>
                  handleDeleteConversation(conversation.identifier)
                }
                isDarkMode={isDarkMode}
              />
            </View>
          </Card>
        ))
      )}
      <ActionButton
        label="新建会话"
        onPress={() => {
          sessionRef.current?.abort();
          setActiveConversationIdentifier(null);
          loadMessages(null);
          setStreamingText('');
          setIsStreaming(false);
          setLocalMessage('已切换到新会话');
        }}
        tone="secondary"
      />

      <SectionTitle isDarkMode={isDarkMode}>对话内容</SectionTitle>
      {messages.length === 0 ? (
        <MessageText isDarkMode={isDarkMode}>
          还没有消息，问一句「这一步为什么这样做」试试。
        </MessageText>
      ) : (
        messages.map(message => (
          <View
            key={message.identifier}
            style={[
              applicationStyles.bubble,
              {
                backgroundColor:
                  message.role === 'user' ? palette.overlay : palette.surface,
              },
            ]}>
            <Text style={[applicationStyles.label, { color: palette.mutedText }]}>
              {message.role === 'user' ? '我' : 'AI 讲解'}
            </Text>
            <Text style={[applicationStyles.message, { color: palette.text }]}>
              {message.content}
            </Text>
          </View>
        ))
      )}
      {isStreaming ? (
        <View
          style={[
            applicationStyles.bubble,
            { backgroundColor: palette.surface },
          ]}>
          <Text style={[applicationStyles.label, { color: palette.mutedText }]}>
            AI 讲解（生成中）
          </Text>
          <Text style={[applicationStyles.message, { color: palette.text }]}>
            {streamingText.length === 0 ? '正在等待模型返回…' : streamingText}
          </Text>
        </View>
      ) : null}

      <TextField
        label="你的问题"
        value={question}
        onChangeText={setQuestion}
        placeholder="例如：第二步为什么要移项？"
        multiline
        isDarkMode={isDarkMode}
      />
      <ActionButton
        label={isStreaming ? '正在生成…' : '发送并获取流式讲解'}
        onPress={handleSend}
        disabled={isStreaming || question.trim().length === 0}
      />
      {isStreaming ? (
        <ActionButton
          label="停止生成（保留已生成内容）"
          onPress={() => sessionRef.current?.abort()}
          tone="danger"
        />
      ) : null}

      {localMessage !== null ? (
        <MessageText isDarkMode={isDarkMode}>{localMessage}</MessageText>
      ) : null}
    </ScrollView>
  );
}
