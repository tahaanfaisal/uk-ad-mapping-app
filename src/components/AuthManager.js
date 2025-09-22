/**
 * AuthManager - Mock Authentication System for Localhost
 * Lets user log in as free or paid, no backend calls.
 */
export class AuthManager {
    constructor() {
        this.isAuthenticated = false;
        this.currentUser = null;
        this.loginModal = null;
    }

    async initialize() {
        console.log('🔐 Initializing Mock Authentication Manager...');

        // Create login modal UI
        this.createLoginModal();

        // Hide the rest of the app until login
        const appRoot = document.getElementById('app-root');
        if (appRoot) appRoot.style.display = 'none';

        return true;
    }

    createLoginModal() {
        const modalHTML = `
            <div id="auth-modal" class="fixed inset-0 bg-gray-100 flex items-center justify-center z-50">
                <div class="bg-white rounded-xl p-8 max-w-md w-full mx-4 shadow-2xl">
                    <div class="text-center mb-6">
                        <h2 class="text-2xl font-bold text-gray-900 mb-2">Access UK AD Mapping</h2>
                        <p class="text-gray-600">Sign in to continue</p>
                    </div>
                    
                    <!-- Login Form -->
                    <div id="login-form" class="space-y-4">
                        <div>
                            <label class="block text-sm font-medium text-gray-700 mb-1">Email</label>
                            <input type="email" id="login-email" 
                                   class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                                   placeholder="your@email.com" required>
                        </div>
                        
                        <div>
                            <label class="block text-sm font-medium text-gray-700 mb-1">Password</label>
                            <input type="password" id="login-password" 
                                   class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                                   placeholder="Enter any password" required>
                        </div>

                        <div>
                            <label class="block text-sm font-medium text-gray-700 mb-1">Role</label>
                            <select id="login-role" 
                                    class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500">
                                <option value="free">Free User</option>
                                <option value="paid">Paid User</option>
                            </select>
                        </div>
                        
                        <button id="login-submit" 
                                class="w-full bg-blue-600 text-white py-2 px-4 rounded-lg hover:bg-blue-700 transition-colors font-medium">
                            Sign In
                        </button>
                    </div>
                </div>
            </div>
        `;

        document.body.insertAdjacentHTML('beforeend', modalHTML);
        this.loginModal = document.getElementById('auth-modal');

        // Attach mock login handler
        document.getElementById('login-submit').addEventListener('click', () => {
            const email = document.getElementById('login-email').value || "guest@example.com";
            const role = document.getElementById('login-role').value;

            this.isAuthenticated = true;
            this.currentUser = { email, role };

            // Hide login modal
            this.loginModal.style.display = 'none';

            // Show app content
            const appRoot = document.getElementById('app-root');
            if (appRoot) appRoot.style.display = 'block';

            console.log(`✅ Logged in as ${email} (${role})`);
            
            alert(`Logged in as ${email} (${role})`);
        });
    }
}
