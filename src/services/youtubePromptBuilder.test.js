/**
 * Tests for YouTube prompt builder: intent detection, use-last-image flow,
 * and sanity check that "Use last image" triggers generateImageFromLastImage.
 */

import {
  buildMinimalYouTubePrompt,
  resolveImageSubjectFromDataset,
  INTENT,
  detectIntent,
} from './youtubePromptBuilder';

describe('detectIntent', () => {
  test('detects IMAGE_FROM_LAST when user says "use last image"', () => {
    expect(detectIntent('use last image')).toBe(INTENT.IMAGE_FROM_LAST);
    expect(detectIntent('Use last image to make it darker')).toBe(INTENT.IMAGE_FROM_LAST);
    expect(detectIntent('from last image')).toBe(INTENT.IMAGE_FROM_LAST);
  });

  test('detects IMAGE when user says generate/create image', () => {
    expect(detectIntent('generate an image of a cat')).toBe(INTENT.IMAGE);
    expect(detectIntent('create image based on most views')).toBe(INTENT.IMAGE);
  });
});

describe('buildMinimalYouTubePrompt with useLastImage', () => {
  test('when useLastImage is true and intent is IMAGE_FROM_LAST, prompt tells model to call generateImageFromLastImage', () => {
    const userMessage = 'use last image and make it look like a poster';
    const { prompt, intent } = buildMinimalYouTubePrompt(userMessage, {
      videoCount: 5,
      useLastImage: true,
    });
    expect(intent).toBe(INTENT.IMAGE_FROM_LAST);
    expect(prompt).toMatch(/generateImageFromLastImage/i);
    expect(prompt).toMatch(/last uploaded image/i);
    expect(prompt).not.toMatch(/suggest they upload/);
  });

  test('when useLastImage is false and user said "last image", prompt suggests uploading', () => {
    const userMessage = 'use last image';
    const { prompt, intent } = buildMinimalYouTubePrompt(userMessage, {
      videoCount: 5,
      useLastImage: false,
    });
    expect(intent).toBe(INTENT.IMAGE_FROM_LAST);
    expect(prompt).toMatch(/upload/i);
  });

  test('when useLastImage is true and user asks for image, prompt uses generateImageFromLastImage so client provides reference', () => {
    const userMessage = 'generate an image of a sunset';
    const { prompt, intent } = buildMinimalYouTubePrompt(userMessage, {
      videoCount: 5,
      useLastImage: true,
    });
    expect(intent).toBe(INTENT.IMAGE);
    expect(prompt).toMatch(/generateImageFromLastImage/i);
    expect(prompt).not.toMatch(/Call generateImage\b/);
  });
});

describe('resolveImageSubjectFromDataset', () => {
  const videos = [
    { title: 'Video A', views: 100, likes: 10, comments: 5 },
    { title: 'Video B', views: 500, likes: 50, comments: 20 },
    { title: 'Video C', views: 200, likes: 30, comments: 15 },
  ];

  test('returns null for empty or irrelevant message', () => {
    expect(resolveImageSubjectFromDataset('', videos)).toBeNull();
    expect(resolveImageSubjectFromDataset('what is the weather', videos)).toBeNull();
  });

  test('resolves "most views" to the video with highest views', () => {
    const fact = resolveImageSubjectFromDataset('create an image based on the music with the most views', videos);
    expect(fact).not.toBeNull();
    expect(fact).toMatch(/Video B/);
    expect(fact).toMatch(/500/);
  });
});
