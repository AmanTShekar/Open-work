package security

import (
	"strings"
	"sync"
	"time"

	"github.com/gofiber/fiber/v2"
)

const (
	LocalUserIDKey     = "user_id"
	LocalIsOrgOwnerKey = "is_org_owner"
)

// UserBlocklist provides O(1) in-memory immediate revocation for deactivated users' remaining access JWT lifetime.
type UserBlocklist struct {
	mu      sync.RWMutex
	blocked map[string]time.Time
}

// NewUserBlocklist constructs a thread-safe revocation cache.
func NewUserBlocklist() *UserBlocklist {
	return &UserBlocklist{blocked: make(map[string]time.Time)}
}

// Revoke blocks a user's remaining access tokens for `ttl` (e.g. AccessTokenTTL + 1m).
func (ub *UserBlocklist) Revoke(userID string, ttl time.Duration) {
	if ub == nil || userID == "" {
		return
	}
	ub.mu.Lock()
	ub.blocked[userID] = time.Now().Add(ttl)
	ub.mu.Unlock()
}

// Allow removes a user from the blocklist upon reactivation.
func (ub *UserBlocklist) Allow(userID string) {
	if ub == nil || userID == "" {
		return
	}
	ub.mu.Lock()
	delete(ub.blocked, userID)
	ub.mu.Unlock()
}

// IsRevoked reports whether the user was recently deactivated.
func (ub *UserBlocklist) IsRevoked(userID string) bool {
	if ub == nil || userID == "" {
		return false
	}
	ub.mu.RLock()
	until, ok := ub.blocked[userID]
	ub.mu.RUnlock()
	if !ok {
		return false
	}
	if time.Now().After(until) {
		ub.mu.Lock()
		delete(ub.blocked, userID)
		ub.mu.Unlock()
		return false
	}
	return true
}

// SecurityHeaders adds hardened HTTP response headers to every API response.
func SecurityHeaders() fiber.Handler {
	return func(c *fiber.Ctx) error {
		c.Set("X-Content-Type-Options", "nosniff")
		c.Set("X-Frame-Options", "DENY")
		c.Set("Referrer-Policy", "strict-origin-when-cross-origin")
		c.Set("Permissions-Policy", "geolocation=(), payment=()")
		c.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
		return c.Next()
	}
}

type bucket struct {
	tokens     float64
	lastRefill time.Time
}

// RateLimiter provides an in-memory per-IP token-bucket rate limiter with zero external dependencies.
type RateLimiter struct {
	mu       sync.Mutex
	buckets  map[string]*bucket
	capacity float64
	rate     float64 // tokens per second
	hits     uint64
}

// NewRateLimiter creates a token-bucket limiter allowing burst `capacity` requests refilling over `window`.
func NewRateLimiter(capacity int, window time.Duration) *RateLimiter {
	return &RateLimiter{
		buckets:  make(map[string]*bucket),
		capacity: float64(capacity),
		rate:     float64(capacity) / window.Seconds(),
	}
}

// Middleware rejects requests exceeding the per-IP bucket with HTTP 429.
func (rl *RateLimiter) Middleware(scope string) fiber.Handler {
	return func(c *fiber.Ctx) error {
		key := scope + ":" + c.IP()
		now := time.Now()

		rl.mu.Lock()
		rl.hits++
		if rl.hits%512 == 0 {
			cutoff := now.Add(-10 * time.Minute)
			for k, old := range rl.buckets {
				if old.lastRefill.Before(cutoff) {
					delete(rl.buckets, k)
				}
			}
		}
		b, ok := rl.buckets[key]
		if !ok {
			b = &bucket{tokens: rl.capacity, lastRefill: now}
			rl.buckets[key] = b
		} else {
			elapsed := now.Sub(b.lastRefill).Seconds()
			b.tokens += elapsed * rl.rate
			if b.tokens > rl.capacity {
				b.tokens = rl.capacity
			}
			b.lastRefill = now
		}

		if b.tokens < 1.0 {
			rl.mu.Unlock()
			return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{
				"error": "rate limit exceeded, please try again shortly",
			})
		}
		b.tokens -= 1.0
		rl.mu.Unlock()
		return c.Next()
	}
}

// RequireAuth verifies the Bearer access JWT, checks instant user revocation, and sets context locals.
func RequireAuth(jwtSecret []byte, blocklist ...*UserBlocklist) fiber.Handler {
	var bl *UserBlocklist
	if len(blocklist) > 0 {
		bl = blocklist[0]
	}
	return func(c *fiber.Ctx) error {
		authHeader := strings.TrimSpace(c.Get("Authorization"))
		if !strings.HasPrefix(authHeader, "Bearer ") {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "missing bearer token"})
		}
		tokenStr := strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
		claims, err := ParseToken(jwtSecret, tokenStr, "access")
		if err != nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "invalid or expired token"})
		}
		if bl != nil && bl.IsRevoked(claims.UserID) {
			return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "account is deactivated"})
		}
		c.Locals(LocalUserIDKey, claims.UserID)
		c.Locals(LocalIsOrgOwnerKey, claims.IsOrgOwner)
		return c.Next()
	}
}

// CurrentUser extracts authenticated user ID and org-owner status from Fiber locals.
func CurrentUser(c *fiber.Ctx) (userID string, isOrgOwner bool) {
	uid, _ := c.Locals(LocalUserIDKey).(string)
	owner, _ := c.Locals(LocalIsOrgOwnerKey).(bool)
	return uid, owner
}
