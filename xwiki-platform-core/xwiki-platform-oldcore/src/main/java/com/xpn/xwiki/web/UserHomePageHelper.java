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
package com.xpn.xwiki.web;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

import org.apache.commons.lang3.StringUtils;
import org.xwiki.model.EntityType;
import org.xwiki.model.reference.DocumentReference;

import com.xpn.xwiki.XWiki;
import com.xpn.xwiki.XWikiContext;
import com.xpn.xwiki.XWikiException;
import com.xpn.xwiki.doc.XWikiDocument;
import com.xpn.xwiki.objects.BaseObject;

/**
 * Computes the page a user should be sent to when opening the wiki home page, and validates the pages users are allowed
 * to choose.
 * <p>
 * The target is resolved with the following precedence:
 * <ol>
 * <li>the {@code defaultHomePage} property of the {@code XWiki.XWikiUsers} object of the user profile;</li>
 * <li>the first matching entry of the group defaults page ({@code HomePage.GroupDefaults}, lines of
 * {@code Group=Page});</li>
 * <li>the {@code defaultHomePage} wiki preference ({@code XWiki.XWikiPreferences}).</li>
 * </ol>
 * When no value is found, or when the resolved page does not exist, is not viewable by the user, is the home page
 * itself or is not part of the optional candidate list ({@code HomePage.HomePageConfig}), the request is rendered
 * normally so that the user always ends up on a working page.
 * <p>
 * The redirect keeps the query string of the original request (except for the specific viewers and exports that are
 * not redirected at all).
 *
 * @version $Id$
 * @since 18.1.0
 */
public final class UserHomePageHelper
{
    /**
     * Name of the user preference (and {@code XWiki.XWikiUsers} property) holding the default home page reference.
     */
    public static final String PREFERENCE_NAME = "defaultHomePage";

    /**
     * Space holding the configuration and UI pages of the feature.
     */
    public static final String SPACE_NAME = "HomePage";

    /**
     * Name of the page listing the pages users are allowed to choose (one page reference per line, {@code Space.*} and
     * {@code *} are supported). When the page is missing or empty, any page can be chosen.
     */
    public static final String CONFIG_PAGE_NAME = "HomePageConfig";

    /**
     * Name of the page holding the group defaults (one {@code Group=Page} entry per line, first match wins).
     */
    public static final String GROUP_DEFAULTS_PAGE_NAME = "GroupDefaults";

    private static final String USERS_CLASS_NAME = "XWikiUsers";

    private static final String VIEW_ACTION = "view";

    /**
     * Request parameters that select a specific rendering of the home page (comments viewer, export, revision, ...).
     * When one of them is used the user explicitly asked for something else than the plain home page, so no redirect is
     * performed.
     */
    private static final List<String> NON_REDIRECT_PARAMETERS =
        List.of("xpage", "viewer", "rev", "output", "sheet", "data");

    private UserHomePageHelper()
    {
    }

    /**
     * Compute the URL of the home page configured for the current user.
     *
     * @param context the current request context
     * @return the URL to redirect to, or {@code null} when the current request must be rendered normally
     * @throws XWikiException when the access rights of the target page cannot be evaluated
     */
    public static String getRedirectURL(XWikiContext context) throws XWikiException
    {
        // Anonymous users have no profile, hence no preference: they always get the standard home page.
        if (context.getUserReference() == null) {
            return null;
        }

        // Only redirect the plain "view" of the home page, not a specific viewer/export/revision of it.
        XWikiRequest request = context.getRequest();
        if (request != null) {
            for (String parameter : NON_REDIRECT_PARAMETERS) {
                if (StringUtils.isNotEmpty(request.getParameter(parameter))) {
                    return null;
                }
            }
        }

        XWiki xwiki = context.getWiki();
        XWikiDocument document = context.getDoc();
        if (xwiki == null || document == null || !isHomePage(context, document)) {
            return null;
        }

        DocumentReference target = resolveTarget(context);
        if (target == null || target.equals(document.getDocumentReference())) {
            return null;
        }

        XWikiDocument targetDocument = xwiki.getDocument(target, context);
        if (targetDocument == null || targetDocument.isNew()) {
            return null;
        }

        if (!canView(context, targetDocument)) {
            return null;
        }

        if (!isAllowed(context, targetDocument.getFullName())) {
            return null;
        }

        String queryString = request == null ? null : request.getQueryString();
        return xwiki.getURL(target, VIEW_ACTION, queryString, null, context);
    }

    /**
     * @param context the current request context
     * @param document the document being requested
     * @return {@code true} when the given document is the home page of the current wiki
     */
    public static boolean isHomePage(XWikiContext context, XWikiDocument document)
    {
        XWiki xwiki = context.getWiki();
        String homePageFullName = xwiki.getDefaultSpace(context) + "." + xwiki.getDefaultPage(context);
        return homePageFullName.equals(document.getFullName());
    }

    /**
     * @param context the current request context
     * @return the value stored by the current user, or an empty string
     * @throws XWikiException when the user profile cannot be read
     */
    public static String getUserHomePage(XWikiContext context) throws XWikiException
    {
        if (context.getUserReference() == null) {
            return "";
        }

        XWikiDocument userDocument = context.getWiki().getDocument(context.getUserReference(), context);
        BaseObject userObject = userDocument == null ? null
            : userDocument.getXObject(new DocumentReference(context.getWikiId(), "XWiki", USERS_CLASS_NAME));
        return userObject == null ? "" : StringUtils.defaultString(userObject.getStringValue(PREFERENCE_NAME));
    }

    /**
     * @param context the current request context
     * @return the page configured for the current user, taken from her profile, her groups, or the wiki preferences
     * @throws XWikiException when the preferences cannot be read
     */
    public static String getEffectiveHomePage(XWikiContext context) throws XWikiException
    {
        String value = getUserHomePage(context);
        if (StringUtils.isBlank(value)) {
            value = getGroupHomePage(context);
        }
        if (StringUtils.isBlank(value) && context.getWiki() != null) {
            value = context.getWiki().getXWikiPreference(PREFERENCE_NAME, "", context);
        }
        return StringUtils.trimToEmpty(value);
    }

    /**
     * @param context the current request context
     * @return the page configured for the first group of the current user that has a default, or an empty string
     * @throws XWikiException when the group defaults cannot be read
     */
    public static String getGroupHomePage(XWikiContext context) throws XWikiException
    {
        List<String> lines = readConfigLines(context, GROUP_DEFAULTS_PAGE_NAME);
        if (lines.isEmpty()) {
            return "";
        }

        Collection<String> groups = context.getWiki().getGroupService(context)
            .listGroupsForUser(context.getUser(), context);
        if (groups == null) {
            return "";
        }

        for (String line : lines) {
            int index = line.indexOf('=');
            if (index <= 0) {
                continue;
            }
            String group = line.substring(0, index).trim();
            String page = line.substring(index + 1).trim();
            if (!page.isEmpty() && groups.contains(group)) {
                return page;
            }
        }

        return "";
    }

    /**
     * @param context the current request context
     * @return the page references users are allowed to choose from; an empty list means "no restriction"
     * @throws XWikiException when the configuration page cannot be read
     */
    public static List<String> getAllowedPages(XWikiContext context) throws XWikiException
    {
        return readConfigLines(context, CONFIG_PAGE_NAME);
    }

    /**
     * @param context the current request context
     * @param fullName the full name of the candidate page
     * @return {@code true} when the page is allowed by the candidate list (or when there is no candidate list)
     * @throws XWikiException when the configuration page cannot be read
     */
    public static boolean isAllowed(XWikiContext context, String fullName) throws XWikiException
    {
        List<String> allowedPages = getAllowedPages(context);
        if (allowedPages.isEmpty()) {
            return true;
        }

        for (String entry : allowedPages) {
            if ("*".equals(entry)) {
                return true;
            }
            if (entry.endsWith(".*")) {
                if (fullName.startsWith(entry.substring(0, entry.length() - 1))) {
                    return true;
                }
            } else if (entry.equals(fullName)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Resolve the page reference entered by a user.
     *
     * @param context the current request context
     * @param input the page reference entered by the user
     * @return the full name of the page, or {@code null} when the reference is invalid
     * @throws XWikiException when the page cannot be read
     */
    public static String normalize(XWikiContext context, String input) throws XWikiException
    {
        String value = StringUtils.trimToNull(input);
        if (value == null) {
            return null;
        }

        DocumentReference reference;
        try {
            reference = context.getWiki().getDocumentReference(value, EntityType.DOCUMENT, context);
        } catch (RuntimeException e) {
            return null;
        }

        if (reference == null) {
            return null;
        }

        XWikiDocument document = context.getWiki().getDocument(reference, context);
        if (document == null || document.isNew()) {
            return null;
        }

        return document.getFullName();
    }

    /**
     * Validate the page reference entered by a user, and explain what is wrong with it.
     *
     * @param context the current request context
     * @param input the page reference entered by the user
     * @return {@code null} when the reference can be used as default home page, an error message otherwise
     * @throws XWikiException when the page cannot be read
     */
    public static String validate(XWikiContext context, String input) throws XWikiException
    {
        if (StringUtils.isBlank(input)) {
            return "请填写一个页面。";
        }

        String fullName = normalize(context, input);
        if (fullName == null) {
            return "页面不存在，或者页面引用格式不正确。";
        }

        XWikiDocument document = context.getWiki().getDocument(context.getWiki().getDocumentReference(fullName,
            EntityType.DOCUMENT, context), context);
        if (!canView(context, document)) {
            return "你没有访问该页面的权限。";
        }

        if (!isAllowed(context, fullName)) {
            return "该页面不在允许的候选页清单里。";
        }

        return null;
    }

    /**
     * Convert the preference value into a document reference.
     *
     * @param context the current request context
     * @return the reference of the configured page, or {@code null}
     * @throws XWikiException when the preferences cannot be read
     */
    public static DocumentReference resolveTarget(XWikiContext context) throws XWikiException
    {
        String value = StringUtils.trimToNull(getEffectiveHomePage(context));
        if (value == null) {
            return null;
        }

        try {
            return context.getWiki().getDocumentReference(value, EntityType.DOCUMENT, context);
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static boolean canView(XWikiContext context, XWikiDocument document) throws XWikiException
    {
        return document != null
            && context.getWiki().getRightService().hasAccessLevel(VIEW_ACTION, context.getUser(),
                document.getFullName(), context);
    }

    private static List<String> readConfigLines(XWikiContext context, String pageName) throws XWikiException
    {
        List<String> lines = new ArrayList<>();

        DocumentReference reference = new DocumentReference(context.getWikiId(), SPACE_NAME, pageName);
        XWikiDocument document = context.getWiki().getDocument(reference, context);
        if (document == null || document.isNew()) {
            return lines;
        }

        for (String line : StringUtils.split(document.getContent(), '\n')) {
            String value = line.trim();
            if (!value.isEmpty() && !value.startsWith("#")) {
                lines.add(value);
            }
        }

        return lines;
    }
}
