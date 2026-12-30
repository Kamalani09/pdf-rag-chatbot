import Answer from './Answer';
import { render, screen, fireEvent } from '@testing-library/react';
import App from './App';

test('accepts a dropped PDF and rejects other files', () => {
  render(<App />);
  const drop = name => fireEvent.drop(screen.getByText('Choose PDF'), {
    dataTransfer: { files: [new File(['test'], name)] }
  });
  drop('notes.txt');
  expect(screen.getByRole('alert')).toBeInTheDocument();
  drop('notes.pdf');
  expect(screen.getByText('Open document')).toBeEnabled();
});

test('formats the answer without page tags', () => {
  const { container } = render(
    <Answer text={'Focus: **Generative AI**. [Page 1]\n- LLMs\n- **RAG**\n[Page 2]'} />
  );
  expect(screen.getByText('Generative AI').tagName).toBe('STRONG');
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  expect(container).not.toHaveTextContent(/Page|\*\*/);
});

test('switches themes and copies clean answers', () => {
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Use dark mode' }));
  expect(screen.getByRole('button', { name: 'Use light mode' })).toBeEnabled();
  const writeText = jest.fn();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<Answer canCopy text="**Botany** [Page 1]" />);
  fireEvent.click(screen.getByText('Copy'));
  expect(writeText).toHaveBeenCalledWith('Botany');
  return screen.findByText('Copied');
});

test('uses the upload token for streaming, fallback and reset', async () => {
  const post = jest.spyOn(require('axios').default || require('axios'), 'post');
  const previousFetch = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ ok: false });
  try {
    post.mockResolvedValueOnce({ data: { success: true, token: 'tab-one', filename: 'sample.pdf',
      chunks_created: 1, suggestions: ['Which subject?'] } })
      .mockResolvedValueOnce({ data: { success: true, answer: 'Biology' } })
      .mockResolvedValueOnce({ data: { success: true } });
    render(<App />);
    fireEvent.drop(screen.getByText('Choose PDF'), {
      dataTransfer: { files: [new File(['sample'], 'sample.pdf')] }
    });
    fireEvent.click(screen.getByText('Open document'));
    fireEvent.click(await screen.findByText('Which subject?'));
    await screen.findByText('Biology');
    fireEvent.click(screen.getByText('Switch PDF'));
    await screen.findByText('Choose PDF');
    for (const options of [global.fetch.mock.calls[0][1], post.mock.calls[1][2], post.mock.calls[2][2]]) {
      expect(options.headers.Authorization).toBe('Bearer tab-one');
    }
  } finally {
    global.fetch = previousFetch;
    post.mockRestore();
  }
});
