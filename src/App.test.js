import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';

jest.mock('./services/firebaseApi', () => ({
  getYouTubeDatasets: () => Promise.resolve([{ datasetId: 'd1', videoCount: 1, createdAt: new Date().toISOString(), channelUrl: null }]),
  saveYouTubeDataset: () => Promise.resolve(),
  getSessions: () => Promise.resolve([]),
  createSession: () => Promise.resolve({ id: 's1' }),
  findUser: () => Promise.resolve(null),
  createUser: () => Promise.resolve(),
}));

jest.mock('./components/Chat', () => function MockChat() {
  return <div data-testid="chat-tab">Chat content</div>;
});

test('renders auth when not logged in', () => {
  localStorage.removeItem('chatapp_user');
  render(<App />);
  expect(screen.getByRole('button', { name: /log in|sign in|login/i })).toBeInTheDocument();
});

// Regression: clicking download button (Charge JSON file / Download JSON) in YouTube tab must NEVER switch to Chat tab
test('Download JSON button does not switch to Chat tab', async () => {
  const user = { username: 'testuser', firstName: null, lastName: null };
  localStorage.setItem('chatapp_user', JSON.stringify(user));

  global.fetch = jest.fn()
    .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve('{}') })
    .mockResolvedValueOnce({ ok: true, blob: () => Promise.resolve(new Blob()) });

  render(<App />);

  const youtubeTab = screen.getByRole('button', { name: /youtube channel download/i });
  await userEvent.click(youtubeTab);

  expect(screen.getByRole('heading', { name: /YouTube Channel Download/i })).toBeInTheDocument();
  const downloadBtn = await screen.findByRole('button', { name: /download json/i });
  await userEvent.click(downloadBtn);

  await waitFor(() => {
    expect(screen.getByRole('heading', { name: /YouTube Channel Download/i })).toBeInTheDocument();
  });
  expect(screen.queryByTestId('chat-tab')).not.toBeInTheDocument();

  delete global.fetch;
  localStorage.removeItem('chatapp_user');
});
