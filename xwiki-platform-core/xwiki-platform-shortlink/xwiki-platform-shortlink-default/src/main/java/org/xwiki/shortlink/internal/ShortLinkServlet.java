/*
 * See the NOTICE file distributed with this work for additional
 * information regarding copyright ownership.
 *
 * This is free software; you can redistribute it and/or modify it
 * under the terms of the GNU Lesser General Public License as
 * published by the Free Software Foundation; either version 2.1 of
 * the License, or (at your option) any later version.
 *
 * This software is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public
 * License along with this software; if not, write to the Free
 * Software Foundation, Inc., 51 Franklin St, Fifth Floor, Boston, MA
 * 02110-1301 USA, or see the FSF site: http://www.fsf.org.
 */
package org.xwiki.shortlink.internal;

import java.io.IOException;
import java.io.PrintWriter;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServlet;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.apache.commons.lang3.StringUtils;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.xwiki.container.Container;
import org.xwiki.context.Execution;
import org.xwiki.jakartabridge.servlet.JakartaServletBridge;
import org.xwiki.model.reference.DocumentReference;
import org.xwiki.shortlink.ShortLinkManager;

import com.xpn.xwiki.XWiki;
import com.xpn.xwiki.XWikiContext;
import com.xpn.xwiki.XWikiException;
import com.xpn.xwiki.doc.XWikiDocument;
import com.xpn.xwiki.user.api.XWikiRightService;
import com.xpn.xwiki.user.api.XWikiUser;
import com.xpn.xwiki.web.Utils;
import com.xpn.xwiki.web.XWikiRequest;
import com.xpn.xwiki.web.XWikiResponse;
import com.xpn.xwiki.web.XWikiServletRequest;
import com.xpn.xwiki.web.XWikiServletResponse;
import com.xpn.xwiki.web.XWikiServletContext;

/**
 * Serves {@code /xwiki/p/{code}} by redirecting to the canonical page URL, after checking that the current user is
 * allowed to view the page.
 * <p>
 * The short link is also used as the address bar URL of the page it points to (see {@code htmlheader.vm}), which means
 * a form without an explicit {@code action} posts to {@code /xwiki/p/{code}}. Since the short link is an alias of the
 * page, safe methods (GET/HEAD) get a 302 while the other methods get a 307 redirect so that the method and the request
 * body are preserved and handled by the canonical URL instead of being rejected.
 * <p>
 * The short code is never exposed in the redirect target: when the user has no view right the servlet answers with a
 * 404 (or redirects to the login page for guests) instead of leaking the page path through the {@code Location}
 * header.
 *
 * @version $Id$
 * @since 18.1.0
 */
public class ShortLinkServlet extends HttpServlet
{
    private static final long serialVersionUID = 1L;

    private static final Logger LOGGER = LoggerFactory.getLogger(ShortLinkServlet.class);

    private static final String VIEW_ACTION = "view";

    private static final String HEAD_METHOD = "HEAD";

    private static final String GET_METHOD = "GET";

    private static final String NOT_FOUND_PAGE = "<!DOCTYPE html>\n"
        + "<html lang=\"zh-CN\">\n"
        + "<head><meta charset=\"UTF-8\"><title>链接不存在</title></head>\n"
        + "<body style=\"font-family: sans-serif; text-align: center; padding: 4em;\">\n"
        + "<h1>链接不存在或已失效</h1>\n"
        + "<p>该短链对应的页面不存在，或者你没有访问权限。</p>\n"
        + "<p><a href=\"%s\">返回首页</a></p>\n"
        + "</body>\n"
        + "</html>\n";

    @Override
    protected void service(HttpServletRequest request, HttpServletResponse response)
        throws ServletException, IOException
    {
        XWikiContext context = null;
        try {
            context = initializeXWikiContext(request, response);

            String code = extractCode(request);
            ShortLinkManager manager = Utils.getComponent(ShortLinkManager.class);
            DocumentReference reference = ShortLinkCodeGenerator.isValid(code) ? manager.resolve(code) : null;
            if (reference == null) {
                writeNotFound(request, response);
                return;
            }

            XWikiDocument document = context.getWiki().getDocument(reference, context);
            if (document.isNew()) {
                writeNotFound(request, response);
                return;
            }

            if (!context.getWiki().getRightService()
                .hasAccessLevel(VIEW_ACTION, context.getUser(), document.getFullName(), context)) {
                if (context.getUserReference() == null) {
                    redirectToLogin(request, response, context);
                } else {
                    writeNotFound(request, response);
                }
                return;
            }

            redirectToDocument(request, response, context, document);
        } catch (Exception e) {
            LOGGER.error("处理短链请求 [{}] 失败", request.getRequestURL(), e);
            if (!response.isCommitted()) {
                response.sendError(HttpServletResponse.SC_INTERNAL_SERVER_ERROR);
            }
        } finally {
            cleanup();
        }
    }

    private String extractCode(HttpServletRequest request)
    {
        String pathInfo = request.getPathInfo();
        if (StringUtils.isBlank(pathInfo)) {
            return null;
        }
        String code = pathInfo;
        while (code.startsWith("/")) {
            code = code.substring(1);
        }
        while (code.endsWith("/")) {
            code = code.substring(0, code.length() - 1);
        }
        return code;
    }

    private void redirectToDocument(HttpServletRequest request, HttpServletResponse response, XWikiContext context,
        XWikiDocument document)
    {
        String queryString = StringUtils.trimToNull(request.getQueryString());
        String url = toAbsolute(request, document.getExternalURL(VIEW_ACTION, queryString, context));
        if (HEAD_METHOD.equals(request.getMethod()) || GET_METHOD.equals(request.getMethod())) {
            redirect(response, url);
        } else {
            redirectPreservingMethod(response, url);
        }
    }

    private void redirectToLogin(HttpServletRequest request, HttpServletResponse response, XWikiContext context)
    {
        DocumentReference loginReference = new DocumentReference(context.getWikiId(), "XWiki", "XWikiLogin");
        String shortURL = request.getRequestURL().toString();
        if (StringUtils.isNotBlank(request.getQueryString())) {
            shortURL += "?" + request.getQueryString();
        }
        String redirectParameter =
            "xredirect=" + URLEncoder.encode(shortURL, StandardCharsets.UTF_8);
        String loginURL = toAbsolute(request,
            context.getWiki().getURL(loginReference, "login", redirectParameter, null, context));
        redirect(response, loginURL);
    }

    private void redirect(HttpServletResponse response, String url)
    {
        response.setStatus(HttpServletResponse.SC_FOUND);
        response.setHeader("Location", url);
        setNoCacheHeaders(response);
    }

    /**
     * Redirect while keeping the HTTP method and the request body (307), so that a form submitted to the short URL is
     * then handled by the canonical page URL exactly as if the form had been submitted there.
     *
     * @param response the response to write the redirect to
     * @param url the canonical page URL
     */
    private void redirectPreservingMethod(HttpServletResponse response, String url)
    {
        response.setStatus(HttpServletResponse.SC_TEMPORARY_REDIRECT);
        response.setHeader("Location", url);
        setNoCacheHeaders(response);
    }

    private void setNoCacheHeaders(HttpServletResponse response)
    {
        response.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
        response.setHeader("Pragma", "no-cache");
        response.setDateHeader("Expires", 0);
        response.setHeader("X-Robots-Tag", "noindex");
    }

    private void writeNotFound(HttpServletRequest request, HttpServletResponse response) throws IOException
    {
        response.setStatus(HttpServletResponse.SC_NOT_FOUND);
        response.setContentType("text/html");
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        setNoCacheHeaders(response);
        String homeURL = request.getContextPath() + "/";
        try (PrintWriter writer = response.getWriter()) {
            writer.write(String.format(NOT_FOUND_PAGE, homeURL));
        }
    }

    private String toAbsolute(HttpServletRequest request, String url)
    {
        if (StringUtils.isBlank(url) || url.startsWith("http://") || url.startsWith("https://")) {
            return url;
        }
        String scheme = request.getScheme();
        int port = request.getServerPort();
        boolean defaultPort = ("http".equals(scheme) && port == 80) || ("https".equals(scheme) && port == 443);
        StringBuilder absoluteURL = new StringBuilder(scheme).append("://").append(request.getServerName());
        if (!defaultPort) {
            absoluteURL.append(':').append(port);
        }
        if (!url.startsWith("/")) {
            absoluteURL.append('/');
        }
        return absoluteURL.append(url).toString();
    }

    private XWikiContext initializeXWikiContext(HttpServletRequest request, HttpServletResponse response)
        throws XWikiException
    {
        javax.servlet.ServletContext javaxServletContext =
            JakartaServletBridge.toJavax(request.getServletContext());

        XWikiServletContext xwikiEngine = new XWikiServletContext(javaxServletContext);
        XWikiServletRequest xwikiRequest = new XWikiServletRequest(JakartaServletBridge.toJavax(request));
        XWikiServletResponse xwikiResponse = new XWikiServletResponse(JakartaServletBridge.toJavax(response));

        XWikiContext context = Utils.prepareContext("", xwikiRequest, xwikiResponse, xwikiEngine);

        try {
            org.xwiki.container.servlet.ServletContainerInitializer containerInitializer =
                Utils.getComponent(org.xwiki.container.servlet.ServletContainerInitializer.class);
            containerInitializer.initializeRequest(JakartaServletBridge.toJavax(request), context);
            containerInitializer.initializeResponse(JakartaServletBridge.toJavax(response));
            containerInitializer.initializeSession(JakartaServletBridge.toJavax(request));
        } catch (org.xwiki.container.servlet.ServletContainerException e) {
            throw new XWikiException(XWikiException.MODULE_XWIKI, XWikiException.ERROR_XWIKI_UNKNOWN,
                "Failed to initialize Container component", e);
        }

        XWiki.getXWiki(context);
        context.setURLFactory(context.getWiki().getURLFactoryService().createURLFactory(context.getMode(), context));
        context.getWiki().prepareResources(context);

        // Resolve and validate the current user, like XWikiContextInitializationFilter does for regular requests.
        XWikiUser user = context.getWiki().checkAuth(context);
        if (user != null) {
            DocumentReference userReference = user.getUserReference();
            context.setUserReference(
                XWikiRightService.GUEST_USER.equals(userReference.getName()) ? null : userReference);
        }

        return context;
    }

    private void cleanup()
    {
        try {
            Container container = Utils.getComponent(Container.class);
            container.removeRequest();
            container.removeResponse();
            container.removeSession();
            Utils.getComponent(Execution.class).removeContext();
        } catch (Exception e) {
            LOGGER.debug("Failed to cleanup the request context", e);
        }
    }
}
