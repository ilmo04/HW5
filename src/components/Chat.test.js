import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import Chat, { getLastUserImage } from './Chat';

jest.mock('../services/firebaseApi', () => ({
  getSessions: () => Promise.resolve([]),
  loadMessages: () => Promise.resolve([]),
  createSession: () => Promise.resolve({ id: 's1' }),
  deleteSession: () => Promise.resolve(),
  saveMessage: () => Promise.resolve(),
}));

jest.mock('../services/gemini', () => ({
  streamChat: () => (async function* () {})(),
  chatWithCsvTools: () => Promise.resolve({ text: '' }),
  chatWithYouTubeTools: () => Promise.resolve({ text: '' }),
  CODE_KEYWORDS: /code|python/i,
}));

jest.mock('../services/youtubeApi', () => ({
  uploadDataset: () => Promise.resolve(),
  saveJsonChatInput: () => Promise.resolve(),
  generateImage: () => Promise.resolve({}),
  describeImageToPrompt: () => Promise.resolve({ autoPrompt: '', mergedPrompt: '' }),
  getJsonChatInputFileUrl: () => '',
}));

beforeAll(() => {
  Element.prototype.scrollIntoView = jest.fn();
});

// File loading is only via YouTube Channel Download tab (no drag/drop or attach in chat)
test('chat layout renders and shows New Chat', async () => {
  const user = { username: 'testuser', firstName: null, lastName: null };
  render(<Chat user={user} onLogout={() => {}} />);

  await waitFor(() => {
    expect(screen.getByRole('heading', { name: 'New Chat' })).toBeInTheDocument();
  });
  expect(screen.getByTestId('chat-drop-zone')).toBeInTheDocument();
});

// getLastUserImage: last image = newest user message with images, then last image in that message
test('getLastUserImage returns null for empty messages', () => {
  expect(getLastUserImage([])).toBeNull();
  expect(getLastUserImage(null)).toBeNull();
});

test('getLastUserImage returns null when no user message has images', () => {
  const messages = [
    { id: '1', role: 'user', content: 'Hi', images: undefined },
    { id: '2', role: 'model', content: 'Hello' },
  ];
  expect(getLastUserImage(messages)).toBeNull();
});

test('getLastUserImage returns last image of newest user message with images', () => {
  const messages = [
    { id: '1', role: 'user', content: 'Hi', images: [{ data: 'abc', mimeType: 'image/png' }] },
    { id: '2', role: 'model', content: 'Hello' },
    { id: '3', role: 'user', content: 'Here', images: [{ data: 'first', mimeType: 'image/jpeg' }, { data: 'last', mimeType: 'image/png' }] },
  ];
  const out = getLastUserImage(messages);
  expect(out).not.toBeNull();
  expect(out.messageId).toBe('3');
  expect(out.index).toBe(1);
  expect(out.data).toBe('last');
  expect(out.mimeType).toBe('image/png');
});

test('getLastUserImage ignores model messages', () => {
  const messages = [
    { id: '1', role: 'model', content: 'I generated this', images: [{ data: 'ai', mimeType: 'image/png' }] },
    { id: '2', role: 'user', content: 'Thanks', images: [{ data: 'user', mimeType: 'image/png' }] },
  ];
  const out = getLastUserImage(messages);
  expect(out.data).toBe('user');
});

// Use last image: without dataset, hint says to upload or paste image first (dataset is now loaded only via YouTube tab)
test('chat shows input area', async () => {
  const user = { username: 'testuser', firstName: null, lastName: null };
  render(<Chat user={user} onLogout={() => {}} />);

  await waitFor(() => {
    expect(screen.getByRole('heading', { name: 'New Chat' })).toBeInTheDocument();
  });
  expect(screen.getByPlaceholderText(/Ask a question/i)).toBeInTheDocument();
});
