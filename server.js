const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

// خدمة الملفات الثابتة
app.use(express.static(path.join(__dirname, 'public')));

// تخزين حالة التطبيق
const rooms = new Map();
const users = new Map();

io.on('connection', (socket) => {
    console.log('مستخدم متصل:', socket.id);

    socket.on('user-joined', (userData) => {
        // تخزين معلومات المستخدم
        users.set(socket.id, {
            ...userData,
            socketId: socket.id,
            room: null
        });

        socket.emit('users-list', Array.from(users.values()));
        socket.broadcast.emit('user-joined', userData);
    });

    socket.on('create-room', () => {
        const roomId = generateRoomId();
        const user = users.get(socket.id);
        
        if (user) {
            user.room = roomId;
            users.set(socket.id, user);
            
            rooms.set(roomId, {
                id: roomId,
                users: [socket.id],
                createdAt: new Date()
            });

            socket.join(roomId);
            socket.emit('room-created', roomId);
        }
    });

    socket.on('join-room', (roomId) => {
        const room = rooms.get(roomId);
        const user = users.get(socket.id);
        
        if (room && user) {
            user.room = roomId;
            users.set(socket.id, user);
            
            room.users.push(socket.id);
            rooms.set(roomId, room);
            
            socket.join(roomId);
            socket.emit('room-joined', roomId);
            
            // إعلام جميع المستخدمين في الغرفة
            io.to(roomId).emit('user-joined', user);
            io.to(roomId).emit('users-list', getRoomUsers(roomId));
        } else {
            socket.emit('error', 'الغرفة غير موجودة');
        }
    });

    socket.on('message', (data) => {
        const user = users.get(socket.id);
        if (user && user.room) {
            io.to(user.room).emit('message', {
                user: user,
                message: data.message,
                timestamp: new Date()
            });
        }
    });

    socket.on('offer', (data) => {
        socket.to(data.target).emit('offer', {
            from: socket.id,
            offer: data.offer
        });
    });

    socket.on('answer', (data) => {
        socket.to(data.target).emit('answer', {
            from: socket.id,
            answer: data.answer
        });
    });

    socket.on('ice-candidate', (data) => {
        socket.to(data.target).emit('ice-candidate', {
            from: socket.id,
            candidate: data.candidate
        });
    });

    socket.on('disconnect', () => {
        const user = users.get(socket.id);
        if (user) {
            const roomId = user.room;
            
            // إزالة المستخدم من الغرفة
            if (roomId && rooms.has(roomId)) {
                const room = rooms.get(roomId);
                room.users = room.users.filter(id => id !== socket.id);
                
                if (room.users.length === 0) {
                    rooms.delete(roomId);
                } else {
                    rooms.set(roomId, room);
                    io.to(roomId).emit('user-left', socket.id);
                    io.to(roomId).emit('users-list', getRoomUsers(roomId));
                }
            }
            
            users.delete(socket.id);
            console.log('مستخدم انقطع:', socket.id);
        }
    });
});

// الحصول على مستخدمي الغرفة
function getRoomUsers(roomId) {
    const room = rooms.get(roomId);
    if (!room) return [];
    
    return room.users
        .map(socketId => users.get(socketId))
        .filter(user => user !== undefined);
}

// توليد معرف غرفة عشوائي
function generateRoomId() {
    return Math.random().toString(36).substr(2, 6).toUpperCase();
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`الخادم يعمل على المنفذ ${PORT}`);
    console.log(`افتح http://localhost:${PORT} في المتصفح`);
});