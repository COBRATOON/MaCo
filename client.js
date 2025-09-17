// حالة التطبيق
const appState = {
    connected: false,
    currentRoom: null,
    peers: {},
    localUser: {
        id: generateId(),
        name: generateRandomName(),
        avatar: generateAvatar()
    },
    socket: null,
    peerConnections: {}
};

// عناصر DOM
const elements = {
    usersList: document.getElementById('users-list'),
    messagesContainer: document.getElementById('messages-container'),
    messageInput: document.getElementById('message-input'),
    sendButton: document.getElementById('send-button'),
    connectionInfo: document.getElementById('connection-info'),
    statusIndicator: document.getElementById('status-indicator'),
    createRoomBtn: document.getElementById('create-room'),
    joinRoomBtn: document.getElementById('join-room'),
    roomIdInput: document.getElementById('room-id-input')
};

// إعداد اتصال Socket.io
function setupSocketConnection() {
    appState.socket = io();

    appState.socket.on('connect', () => {
        updateConnectionStatus(true, 'متصل بالخادم');
        addSystemMessage('تم الاتصال بالخادم بنجاح');
        
        // إرسال معلومات المستخدم إلى الخادم
        appState.socket.emit('user-joined', appState.localUser);
    });

    appState.socket.on('disconnect', () => {
        updateConnectionStatus(false, 'انقطع الاتصال بالخادم');
        addSystemMessage('انقطع الاتصال بالخادم');
    });

    appState.socket.on('user-joined', (user) => {
        if (user.id !== appState.localUser.id) {
            addUserToList(user);
            addSystemMessage(`انضم ${user.name} إلى المحادثة`);
            createPeerConnection(user.id);
        }
    });

    appState.socket.on('user-left', (userId) => {
        removeUserFromList(userId);
        addSystemMessage(`غادر مستخدم المحادثة`);
        if (appState.peerConnections[userId]) {
            appState.peerConnections[userId].close();
            delete appState.peerConnections[userId];
        }
    });

    appState.socket.on('room-created', (roomId) => {
        appState.currentRoom = roomId;
        updateConnectionStatus(true, `متصل - الغرفة: ${roomId}`);
        addSystemMessage(`تم إنشاء الغرفة: ${roomId}. شارك هذا الرمز مع الآخرين للانضمام.`);
    });

    appState.socket.on('room-joined', (roomId) => {
        appState.currentRoom = roomId;
        updateConnectionStatus(true, `متصل - الغرفة: ${roomId}`);
        addSystemMessage(`تم الانضمام إلى الغرفة: ${roomId}`);
    });

    appState.socket.on('users-list', (users) => {
        updateUsersList(users);
    });

    appState.socket.on('offer', async (data) => {
        await handleOffer(data);
    });

    appState.socket.on('answer', async (data) => {
        await handleAnswer(data);
    });

    appState.socket.on('ice-candidate', async (data) => {
        await handleIceCandidate(data);
    });

    appState.socket.on('message', (data) => {
        addMessage(data.user, data.message, false);
    });

    appState.socket.on('error', (message) => {
        addSystemMessage(`خطأ: ${message}`);
    });
}

// إنشاء اتصال WebRTC مع نظير
async function createPeerConnection(userId) {
    const configuration = {
        iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' }
        ]
    };

    const peerConnection = new RTCPeerConnection(configuration);
    appState.peerConnections[userId] = peerConnection;

    // إعداد قناة البيانات
    const dataChannel = peerConnection.createDataChannel('chat');
    setupDataChannel(dataChannel, userId);

    peerConnection.ondatachannel = (event) => {
        setupDataChannel(event.channel, userId);
    };

    peerConnection.onicecandidate = (event) => {
        if (event.candidate) {
            appState.socket.emit('ice-candidate', {
                target: userId,
                candidate: event.candidate
            });
        }
    };

    try {
        const offer = await peerConnection.createOffer();
        await peerConnection.setLocalDescription(offer);
        
        appState.socket.emit('offer', {
            target: userId,
            offer: offer
        });
    } catch (error) {
        console.error('Error creating offer:', error);
    }
}

// إعداد قناة البيانات
function setupDataChannel(dataChannel, userId) {
    dataChannel.onopen = () => {
        console.log('Data channel opened with', userId);
        addSystemMessage(`تم إنشاء اتصال مباشر مع مستخدم آخر`);
    };

    dataChannel.onmessage = (event) => {
        try {
            const data = JSON.parse(event.data);
            if (data.type === 'message') {
                addMessage(data.user, data.message, false);
            }
        } catch (error) {
            console.error('Error parsing message:', error);
        }
    };
}

// معالجة عرض الاتصال
async function handleOffer(data) {
    const peerConnection = new RTCPeerConnection({
        iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' }
        ]
    });

    appState.peerConnections[data.from] = peerConnection;

    peerConnection.ondatachannel = (event) => {
        setupDataChannel(event.channel, data.from);
    };

    peerConnection.onicecandidate = (event) => {
        if (event.candidate) {
            appState.socket.emit('ice-candidate', {
                target: data.from,
                candidate: event.candidate
            });
        }
    };

    await peerConnection.setRemoteDescription(data.offer);
    const answer = await peerConnection.createAnswer();
    await peerConnection.setLocalDescription(answer);

    appState.socket.emit('answer', {
        target: data.from,
        answer: answer
    });
}

// معالجة إجابة الاتصال
async function handleAnswer(data) {
    const peerConnection = appState.peerConnections[data.from];
    if (peerConnection) {
        await peerConnection.setRemoteDescription(data.answer);
    }
}

// معالجة مرشح ICE
async function handleIceCandidate(data) {
    const peerConnection = appState.peerConnections[data.from];
    if (peerConnection) {
        await peerConnection.addIceCandidate(data.candidate);
    }
}

// إرسال رسالة إلى جميع الأقران
function sendMessageToPeers(message) {
    Object.keys(appState.peerConnections).forEach(userId => {
        const peerConnection = appState.peerConnections[userId];
        if (peerConnection) {
            const dataChannels = peerConnection.getDataChannels();
            if (dataChannels.length > 0 && dataChannels[0].readyState === 'open') {
                dataChannels[0].send(JSON.stringify({
                    type: 'message',
                    user: appState.localUser,
                    message: message,
                    timestamp: new Date().toISOString()
                }));
            }
        }
    });
}

// تهيئة التطبيق
function initApp() {
    setupSocketConnection();
    setupEventListeners();
    addSystemMessage('مرحباً! قم بإنشاء غرفة جديدة أو الانضمام إلى غرفة موجودة للبدء.');
}

// إعداد مستمعي الأحداث
function setupEventListeners() {
    elements.sendButton.addEventListener('click', sendMessage);
    elements.messageInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') sendMessage();
    });

    elements.createRoomBtn.addEventListener('click', createRoom);
    elements.joinRoomBtn.addEventListener('click', joinRoom);
}

// إنشاء غرفة جديدة
function createRoom() {
    appState.socket.emit('create-room');
}

// الانضمام إلى غرفة
function joinRoom() {
    const roomId = elements.roomIdInput.value.trim();
    if (!roomId) {
        addSystemMessage('يرجى إدخال معرف الغرفة');
        return;
    }
    appState.socket.emit('join-room', roomId);
}

// إرسال رسالة
function sendMessage() {
    const message = elements.messageInput.value.trim();
    if (!message) return;

    // إضافة الرسالة للواجهة
    addMessage(appState.localUser, message, true);
    
    // إرسال الرسالة عبر Socket.io والخوادم
    appState.socket.emit('message', {
        room: appState.currentRoom,
        message: message,
        user: appState.localUser
    });
    
    // إرسال الرسالة مباشرة إلى الأقران عبر WebRTC
    sendMessageToPeers(message);
    
    // مسح حقل الإدخال
    elements.messageInput.value = '';
}

// إضافة رسالة إلى الواجهة
function addMessage(user, content, isSent = false) {
    const messageElement = document.createElement('div');
    messageElement.className = `message ${isSent ? 'sent' : 'received'}`;
    
    const time = new Date().toLocaleTimeString([], { 
        hour: '2-digit', 
        minute: '2-digit' 
    });

    messageElement.innerHTML = `
        ${!isSent ? `<div class="message-sender">${user.name}</div>` : ''}
        <div class="message-content">${content}</div>
        <div class="message-time">${time}</div>
    `;

    elements.messagesContainer.appendChild(messageElement);
    elements.messagesContainer.scrollTop = elements.messagesContainer.scrollHeight;
}

// إضافة رسالة نظام
function addSystemMessage(content) {
    const systemMessage = document.createElement('div');
    systemMessage.className = 'message received';
    systemMessage.style.backgroundColor = '#fef3c7';
    systemMessage.style.textAlign = 'center';
    systemMessage.style.fontStyle = 'italic';
    
    const time = new Date().toLocaleTimeString([], { 
        hour: '2-digit', 
        minute: '2-digit' 
    });

    systemMessage.innerHTML = `
        <div class="message-content">${content}</div>
        <div class="message-time">${time}</div>
    `;

    elements.messagesContainer.appendChild(systemMessage);
    elements.messagesContainer.scrollTop = elements.messagesContainer.scrollHeight;
}

// إضافة مستخدم إلى القائمة
function addUserToList(user) {
    const userItem = document.createElement('li');
    userItem.className = 'user-item online';
    userItem.id = `user-${user.id}`;
    
    userItem.innerHTML = `
        <div class="user-avatar">${user.avatar}</div>
        <div class="user-info">
            <div class="user-name">${user.name}</div>
            <div class="user-status">متصل الآن</div>
        </div>
    `;

    elements.usersList.appendChild(userItem);
}

// إزالة مستخدم من القائمة
function removeUserFromList(userId) {
    const userElement = document.getElementById(`user-${userId}`);
    if (userElement) {
        userElement.remove();
    }
}

// تحديث قائمة المستخدمين
function updateUsersList(users) {
    elements.usersList.innerHTML = '';
    users.forEach(user => {
        if (user.id !== appState.localUser.id) {
            addUserToList(user);
        }
    });
}

// تحديث حالة الاتصال
function updateConnectionStatus(connected, message) {
    appState.connected = connected;
    elements.connectionInfo.textContent = message;
    
    if (connected) {
        elements.statusIndicator.style.background = 'var(--success)';
        elements.statusIndicator.style.animation = 'pulse 2s infinite';
    } else {
        elements.statusIndicator.style.background = 'var(--danger)';
        elements.statusIndicator.style.animation = 'none';
    }
}

// دوال المساعدة
function generateId() {
    return Math.random().toString(36).substr(2, 9);
}

function generateRandomName() {
    const names = ['أحمد', 'محمد', 'سارة', 'فاطمة', 'علي', 'مريم', 'يوسف', 'زينب'];
    return names[Math.floor(Math.random() * names.length)];
}

function generateAvatar() {
    const avatars = ['😊', '😎', '🤩', '😍', '🧠', '🚀', '🌟', '💻'];
    return avatars[Math.floor(Math.random() * avatars.length)];
}

// تهيئة التطبيق عند التحميل
document.addEventListener('DOMContentLoaded', initApp);