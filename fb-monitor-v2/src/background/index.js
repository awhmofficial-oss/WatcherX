import { sendWebhook, testWebhook } from './discord.js';
import { createRateLimiter } from './rate-limit.js';
import { createBatcher } from './batcher.js';
import {
  getSettings,
  updateGroups,
  appendLog,
  appendForwardHistory,
  isOnboardingComplete
} from '../lib/storage.js';
import { isDuplicate, markSeen, cleanExpired } from '../lib/dedup.js';
import { matchKeywords } from '../lib/keyword-engine.js';
import { getSuggestions } from '../lib/suggest.js';

// --- Initialization ---

const rateLimiter = createRateLimiter();

// The function that actually sends the post to Discord
const performSend = async (item) => {
  if (!rateLimiter.canSend()) {
    return false; // Skip if paused, will retry later or handle failure
  }

  const { post, matchedKeywords, settings } = item;
  
  const payload = {
    content: null,
    embeds: [{
      title: `🔔 New match in ${post.groupName || 'Unknown Group'}`,
      description: post.text.length > 2048 ? post.text.substring(0, 2045) + '...' : post.text,
      url: post.postUrl,
      color: 0x5865F2,
      timestamp: new Date().toISOString()
    }]
  };

  if (!settings.batterySaver) {
    if (post.imageUrl) {
      payload.embeds[0].thumbnail = { url: post.imageUrl };
    }
    payload.embeds[0].fields = [
      { name: "👤 Author", value: post.author || 'Unknown', inline: true },
      { name: "🔑 Keywords", value: matchedKeywords.join(', '), inline: true }
    ];
    payload.embeds[0].footer = { text: `Groups Watcher • ${post.groupName || 'FB Group'}` };
  } else {
    payload.embeds[0].description = post.text.length > 500 ? post.text.substring(0, 497) + '...' : post.text;
  }

  try {
    const result = await sendWebhook(settings.webhookURL, payload);
    if (result.success) {
      rateLimiter.recordSuccess();
      chrome.action.setBadgeText({ text: '' });
      await appendLog({
        status: '✅',
        timestamp: Date.now(),
        groupName: post.groupName,
        text: post.text.substring(0, 50) + '...'
      });
      await appendForwardHistory(post);
      return true;
    } else {
      rateLimiter.recordFailure(result.status, result.headers);
      if (rateLimiter.isPaused()) {
        chrome.action.setBadgeText({ text: '⏸' });
        chrome.action.setBadgeBackgroundColor({ color: '#ED4245' });
        chrome.notifications.create({
          type: 'basic',
          iconUrl: '../icons/icon-48.png',
          title: 'Rate Limited',
          message: 'Discord rate limit hit. Paused for 5 minutes.'
        });
      }
      return false; // Failed
    }
  } catch (error) {
    console.error("Webhook send failed", error);
    rateLimiter.recordFailure(0, null);
    return false;
  }
};

const batcher = createBatcher(performSend);

// Update batcher config based on settings
const updateBatcherConfig = async () => {
  const settings = await getSettings();
  batcher.setMode(settings.batchMode, {
    batchMinutes: settings.batchMinutes,
    batchCount: settings.batchCount,
    cooldownSec: settings.cooldownSec
  });
};

// --- Listeners ---

chrome.runtime.onInstalled.addListener(async () => {
  const onboarded = await isOnboardingComplete();
  if (!onboarded) {
    chrome.tabs.create({ url: chrome.runtime.getURL('onboarding/onboarding.html') });
  }
  await updateBatcherConfig();
  chrome.alarms.create('pollScan', { periodInMinutes: 1 });
  chrome.alarms.create('cleanDedup', { periodInMinutes: 60 });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'NEW_POST') {
    handleNewPost(message.data).then(() => sendResponse({ received: true }));
    return true;
  }
  
  if (message.type === 'GROUPS_DISCOVERED') {
    updateGroups([{
      groupId: message.data.id,
      name: message.data.name,
      url: message.data.url,
      lastScan: Date.now()
    }]);
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'SCAN_REQUEST') {
    chrome.tabs.query({ url: "*://*.facebook.com/groups/*" }, (tabs) => {
      tabs.forEach(tab => {
        chrome.tabs.sendMessage(tab.id, { type: 'FORCE_SCAN' }).catch(() => {});
      });
    });
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'AUTO_DISCOVER_GROUPS') {
    chrome.tabs.query({ url: "*://*.facebook.com/*" }, (tabs) => {
      if (tabs.length === 0) {
        sendResponse({ success: false, error: 'Silakan buka minimal 1 tab Facebook (facebook.com) terlebih dahulu.' });
        return;
      }
      
      chrome.tabs.sendMessage(tabs[0].id, { type: 'SILENT_DISCOVER' }, async (response) => {
         if (chrome.runtime.lastError) {
             sendResponse({ success: false, error: 'Gagal menghubungi tab Facebook. Silakan muat ulang (refresh) tab Facebook Anda lalu coba lagi.' });
             return;
         }
         if (response && response.success && response.groups) {
            const groupsToSave = response.groups.map(g => ({
              groupId: g.id,
              name: g.name,
              url: g.url,
              active: true,
              lastScan: Date.now()
            }));
            await updateGroups(groupsToSave);
            sendResponse({ success: true, count: groupsToSave.length, groups: groupsToSave });
         } else {
            sendResponse(response || { success: false, error: 'Tidak ada respons dari script.' });
         }
      });
    });
    return true;
  }

  if (message.type === 'WEBHOOK_TEST') {
    testWebhook(message.url).then(sendResponse);
    return true;
  }

  if (message.type === 'GET_SUGGESTIONS') {
    getSuggestions().then(sendResponse);
    return true;
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'batchFlush') {
    batcher.flush();
  } else if (alarm.name === 'cleanDedup') {
    await cleanExpired();
  } else if (alarm.name === 'pollScan') {
    const settings = await getSettings();
    if (!settings.scanningEnabled) return;
    
    chrome.tabs.query({ url: "*://*.facebook.com/*" }, (tabs) => {
      if (tabs.length > 0) {
        const monitoredGroups = settings.groups.filter(g => settings.monitorAll || g.active);
        if (monitoredGroups.length > 0) {
           chrome.tabs.sendMessage(tabs[0].id, { type: 'SILENT_SCAN', groups: monitoredGroups }).catch(() => {});
        }
      }
    });
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  // Content scripts are automatically injected via manifest.json
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local') {
    if (changes.batchMode || changes.batchMinutes || changes.batchCount || changes.cooldownSec) {
      updateBatcherConfig();
    }
  }
});

// --- Core Handling Logic ---

async function handleNewPost(post) {
  const settings = await getSettings();
  if (!settings.scanningEnabled) return;

  // Check if group is monitored
  const isMonitored = settings.monitorAll || settings.groups.includes(post.groupId);
  if (!isMonitored) return;

  const isDup = await isDuplicate(post.id);
  if (isDup) return;

  await markSeen(post.id);

  const matchResult = matchKeywords(post.text, post.author, settings);
  if (matchResult.matched && !matchResult.excluded) {
    batcher.enqueue({ post, matchedKeywords: matchResult.keywords, settings });
  }
}

rateLimiter.onResume = () => {
  chrome.action.setBadgeText({ text: '' });
  batcher.flush();
};


